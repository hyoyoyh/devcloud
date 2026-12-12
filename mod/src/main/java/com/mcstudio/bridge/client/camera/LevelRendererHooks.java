package com.mcstudio.bridge.client.camera;

/** Implemented by {@code LevelRendererMixin}. */
public interface LevelRendererHooks {
    /** The next main-view {@code setupRender} recomputes its visible sections (the virtual pass replaced them). */
    void mcsb$refreshVisibleSections();
}
