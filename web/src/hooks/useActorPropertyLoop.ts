import { useEffect, useMemo, useRef } from 'react';
import type { BridgeClient } from '../net/BridgeClient';
import type { ActorTransformPayload, Target } from '../protocol/packets';
import {
  evaluateActorRuntimeProps,
  evaluateActorWorldTransform,
  hasTransformKeyframes,
  sameActorRuntimeProps,
  sameActorTransform,
  type ActorRuntimeProps,
} from '../studio/bbsEvaluator';
import { resolveActorProtocolTarget } from '../studio/state';
import type { Actor } from '../studio/types';

/**
 * Samples the active actor's BBS `propertyTracks` (`texture`, `visible`, `color`, `lighting`, `action_clip`)
 * during playback, scrubbing, and live inspector edits, and sends `SET_ACTOR_PROPS` to `/mod`
 * only when at least one evaluated property differs from the previously transmitted frame.
 */
export function useActorPropertyLoop(
  client: BridgeClient,
  actor: Actor,
  target: Target,
  frame: number,
  connected: boolean,
): ActorRuntimeProps {
  const evaluated = useMemo(() => evaluateActorRuntimeProps(actor, frame), [actor, frame]);
  const lastSent = useRef<{ target: Target; props: ActorRuntimeProps } | null>(null);
  const latest = useRef({ target, props: evaluated });
  latest.current = { target, props: evaluated };

  // Resend current evaluated actor properties whenever the WebSocket (re)opens.
  useEffect(
    () =>
      client.onOpen(() => {
        lastSent.current = null;
        const { target: t, props: p } = latest.current;
        if (client.sendActorProps(t, p.texture, p.visible, p.color.argb, p.lighting, p.actionClip)) {
          lastSent.current = { target: t, props: p };
        }
      }),
    [client],
  );

  useEffect(() => {
    if (!connected) {
      lastSent.current = null;
      return;
    }
    if (
      lastSent.current &&
      lastSent.current.target === target &&
      sameActorRuntimeProps(lastSent.current.props, evaluated)
    ) {
      return;
    }
    if (
      client.sendActorProps(
        target,
        evaluated.texture,
        evaluated.visible,
        evaluated.color.argb,
        evaluated.lighting,
        evaluated.actionClip,
      )
    ) {
      lastSent.current = { target, props: evaluated };
    }
  }, [client, connected, target, evaluated]);

  return evaluated;
}

export interface SeedTransformFn {
  (actorId: string, target: Target, transform: ActorTransformPayload): void;
}

/**
 * Multi-actor property & world transform synchronization loop:
 * Evaluates and transmits `SET_ACTOR_PROPS` and `SET_ACTOR_TRANSFORM` for EVERY actor in `actors`
 * whenever its evaluated values change (e.g. during playback, scrubbing, or live inspector edits).
 */
export function useMultiActorSyncLoop(
  client: BridgeClient,
  actors: readonly Actor[],
  activeActorId: string,
  frame: number,
  connected: boolean,
  /** Actor forced invisible in game (the one an F7 replay take is recording into). */
  hiddenActorId: string | null = null,
): SeedTransformFn {
  const lastPropsRef = useRef<Map<string, { target: Target; props: ActorRuntimeProps }>>(new Map());
  const lastTransformRef = useRef<Map<string, { target: Target; transform: ActorTransformPayload }>>(new Map());
  const latest = useRef({ actors, activeActorId, frame, hiddenActorId });
  latest.current = { actors, activeActorId, frame, hiddenActorId };

  const syncAll = (force: boolean) => {
    const { actors: list, activeActorId: activeId, frame: f, hiddenActorId: hiddenId } = latest.current;
    const active = list.find((a) => a.id === activeId) ?? list[0];
    const ordered = active ? [active, ...list.filter((a) => a.id !== active.id)] : [...list];
    const claimedTargets = new Set<string>();
    const activeIds = new Set(list.map((a) => a.id));

    // Prune deleted actors from caches
    for (const id of lastPropsRef.current.keys()) {
      if (!activeIds.has(id)) lastPropsRef.current.delete(id);
    }
    for (const id of lastTransformRef.current.keys()) {
      if (!activeIds.has(id)) lastTransformRef.current.delete(id);
    }

    for (const actor of ordered) {
      const target = resolveActorProtocolTarget(actor);
      const targetKey = typeof target === 'number' ? `n:${target}` : `s:${target}`;
      if (claimedTargets.has(targetKey)) continue;
      claimedTargets.add(targetKey);

      const evaluated = evaluateActorRuntimeProps(actor, f);
      const props = actor.id === hiddenId ? { ...evaluated, visible: false } : evaluated;
      const prevProps = lastPropsRef.current.get(actor.id);
      if (force || !prevProps || prevProps.target !== target || !sameActorRuntimeProps(prevProps.props, props)) {
        if (
          client.sendActorProps(target, props.texture, props.visible, props.color.argb, props.lighting, props.actionClip)
        ) {
          lastPropsRef.current.set(actor.id, { target, props });
        }
      }

      if (actor.hasWorldTransform || hasTransformKeyframes(actor)) {
        const tf = evaluateActorWorldTransform(actor, f);
        const prevTf = lastTransformRef.current.get(actor.id);
        if (force || !prevTf || prevTf.target !== target || !sameActorTransform(prevTf.transform, tf)) {
          if (client.sendActorTransform(target, tf)) {
            lastTransformRef.current.set(actor.id, { target, transform: tf });
          }
        }
      }
    }
  };

  useEffect(
    () =>
      client.onOpen(() => {
        lastPropsRef.current.clear();
        lastTransformRef.current.clear();
        syncAll(true);
      }),
    [client],
  );

  useEffect(() => {
    if (!connected) {
      lastPropsRef.current.clear();
      lastTransformRef.current.clear();
      return;
    }
    syncAll(false);
  }, [client, connected, actors, activeActorId, frame, hiddenActorId]);

  return (actorId: string, target: Target, transform: ActorTransformPayload) => {
    lastTransformRef.current.set(actorId, { target, transform });
  };
}
