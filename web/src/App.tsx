import { useCallback, useMemo, useState } from 'react';
import { ConnectionStatus } from './components/ConnectionStatus';
import { ModelPanel } from './components/ModelPanel';
import { PoseEditor } from './components/PoseEditor';
import { StatsPanel } from './components/StatsPanel';
import { useBridge } from './hooks/useBridge';
import { usePoseLoop, type PoseMap } from './hooks/usePoseLoop';
import { BridgeClient } from './net/BridgeClient';
import { DEFAULT_URL, Target } from './protocol/packets';

// ?ws=ws://localhost:25581 overrides the bridge address (handy for the standalone dev server).
const BRIDGE_URL = new URLSearchParams(location.search).get('ws') ?? DEFAULT_URL;

export default function App() {
  const client = useMemo(() => new BridgeClient(BRIDGE_URL), []);
  const snapshot = useBridge(client);
  const [pose, setPose] = useState<PoseMap>({});
  const [target, setTarget] = useState<Target>(Target.SELECTED);
  const [sineMode, setSineMode] = useState(false);
  const connected = snapshot.state === 'open';

  const onSinePose = useCallback((p: PoseMap) => setPose(p), []);
  usePoseLoop(client, pose, target, sineMode, onSinePose);

  const reset = () => {
    setSineMode(false);
    setPose({});
    client.sendReset(target);
  };

  return (
    <main>
      <header>
        <h1>MC-Studio Bridge</h1>
        <ConnectionStatus url={BRIDGE_URL} snapshot={snapshot} />
      </header>
      <div className="grid">
        <div className="stack">
          <PoseEditor
            pose={pose}
            target={target}
            sineMode={sineMode}
            disabled={!connected}
            onPose={setPose}
            onTarget={setTarget}
            onSineMode={setSineMode}
            onReset={reset}
          />
        </div>
        <div className="stack">
          <ModelPanel disabled={!connected} onApply={(id) => client.sendModel(target, id)} />
          <StatsPanel snapshot={snapshot} sending={snapshot.txHz > 0} />
        </div>
      </div>
    </main>
  );
}
