import { useCallback, useMemo, useState } from 'react';
import { ConnectionStatus } from './components/ConnectionStatus';
import { RotationSliders } from './components/RotationSliders';
import { StatsPanel } from './components/StatsPanel';
import { useBridge } from './hooks/useBridge';
import { useRotationLoop, type Rotation } from './hooks/useRotationLoop';
import { BridgeClient } from './net/BridgeClient';
import { DEFAULT_URL, Target } from './protocol/packets';

// ?ws=ws://localhost:25581 overrides the bridge address (handy for the standalone dev server).
const BRIDGE_URL = new URLSearchParams(location.search).get('ws') ?? DEFAULT_URL;

export default function App() {
  const client = useMemo(() => new BridgeClient(BRIDGE_URL), []);
  const snapshot = useBridge(client);
  const [rotation, setRotation] = useState<Rotation>({ x: 0, y: 0, z: 0 });
  const [target, setTarget] = useState<Target>(Target.ARMOR_STAND);
  const [sineMode, setSineMode] = useState(false);

  const onSinePose = useCallback((r: Rotation) => setRotation(r), []);
  useRotationLoop(client, rotation, target, sineMode, onSinePose);

  return (
    <main>
      <header>
        <h1>MC-Studio Bridge</h1>
        <ConnectionStatus url={BRIDGE_URL} snapshot={snapshot} />
      </header>
      <div className="grid">
        <RotationSliders
          rotation={rotation}
          target={target}
          sineMode={sineMode}
          disabled={snapshot.state !== 'open'}
          onRotation={setRotation}
          onTarget={setTarget}
          onSineMode={setSineMode}
        />
        <StatsPanel snapshot={snapshot} sending={snapshot.txHz > 0} />
      </div>
    </main>
  );
}
