import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildSkeleton, disposeMaterials, loadMaterials, type Skeleton } from '../bbmodel/skeleton';
import type { BbModel } from '../bbmodel/types';
import type { PoseMap } from '../hooks/usePoseLoop';

interface Props {
  model: BbModel | null;
  /** Latest pose, read every animation frame so slider moves show up without waiting for React. */
  pose: RefObject<PoseMap>;
  selectedBone: string | null;
}

interface Api {
  setModel(model: BbModel | null): void;
  setSelected(bone: string | null): void;
}

/**
 * Three.js viewport. Scene units are blocks, Y up; the model's front (north, -Z) faces the default camera.
 * The pose is applied with the same matrices as the mod's renderer (see bbmodel/skeleton.ts).
 */
export function ModelViewer({ model, pose, selectedBone }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
      setFailure(`WebGL을 사용할 수 없습니다: ${(e as Error).message}`);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a19);
    scene.add(new THREE.AmbientLight(0xffffff, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-2, 4, -3);
    scene.add(sun);
    scene.add(new THREE.GridHelper(4, 16, 0x555550, 0x33332f));
    const axes = new THREE.AxesHelper(0.6); // X red (east), Y green (up), Z blue (south)
    axes.position.set(-2, 0, -2);
    scene.add(axes);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    camera.position.set(-2.2, 1.9, -3.6);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    controls.enableDamping = true;
    controls.update();

    const marker = new THREE.AxesHelper(8); // pivot of the selected bone, in model pixels
    (marker.material as THREE.LineBasicMaterial).depthTest = false;
    marker.renderOrder = 999;

    let skeleton: Skeleton | null = null;
    let materials: THREE.Material[] = [];
    let selected: string | null = null;

    const attachMarker = () => {
      marker.removeFromParent();
      const node = skeleton?.bones.find((b) => b.name === selected);
      node?.object.add(marker);
    };
    const clearModel = () => {
      marker.removeFromParent();
      if (skeleton) {
        scene.remove(skeleton.object);
        skeleton.dispose();
        disposeMaterials(materials);
      }
      skeleton = null;
      materials = [];
    };
    api.current = {
      setModel(next) {
        clearModel();
        if (!next) return;
        materials = loadMaterials(next);
        skeleton = buildSkeleton(next, materials);
        scene.add(skeleton.object);
        attachMarker();
      },
      setSelected(bone) {
        selected = bone;
        attachMarker();
      },
    };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      skeleton?.applyPose(pose.current ?? {});
      controls.update();
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      clearModel();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
  }, [pose]);

  useEffect(() => api.current?.setModel(model), [model]);
  useEffect(() => api.current?.setSelected(selectedBone), [selectedBone, model]);

  return (
    <div className="viewer" ref={host} data-testid="viewer">
      {failure && <p className="viewer-msg">{failure}</p>}
      {!failure && !model && <p className="viewer-msg">.bbmodel 파일을 여기에 드롭하세요</p>}
    </div>
  );
}
