package com.mcstudio.bridge.client.bbmodel;

import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicInteger;

import org.lwjgl.glfw.GLFW;
import org.lwjgl.glfw.GLFWNativeWin32;
import org.lwjgl.opengl.GL;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;
import org.lwjgl.opengl.GL14;
import org.lwjgl.opengl.GL32;
import org.lwjgl.opengl.GLCapabilities;
import org.lwjgl.system.Platform;
import org.lwjgl.system.windows.User32;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Creates and fills textures on its own thread ({@code mcsb-texture-upload}) in a hidden GL context that shares
 * objects with the game's, so neither the storage allocation ({@code glTexImage2D}) nor the pixel copy runs on the
 * render thread. Each finished texture is published with a fence; the render thread only polls the fence
 * ({@code glClientWaitSync} with timeout 0) and then owns the texture.
 *
 * <p>LWJGL only (no MC classes), and no {@code GlStateManager}: the worker context has its own GL state, while
 * {@code GlStateManager}'s caches describe the game's context. Texture ids are shared between the contexts; a texture
 * is never bound in the game's context before the render thread has seen its fence, so a re-bind after the fence
 * makes the contents visible as the GL spec requires for shared objects.
 *
 * <p>Threads: {@link #start}, {@link #destroyWindow} and {@link Pending#poll()}/{@link Pending#cancel} (when it frees
 * a texture) are render-thread only; {@link #submit} and {@link #stop} may be called from any thread.
 */
public final class GlTextureWorker {
    private static final Logger LOGGER = LoggerFactory.getLogger(GlTextureWorker.class);

    public enum State {
        STARTING, RUNNING, FAILED, STOPPED
    }

    /** Frees a texture in the game's context (render thread), keeping {@code GlStateManager}'s cache right. */
    @FunctionalInterface
    public interface TextureDeleter {
        void delete(int textureId);
    }

    private static final Pending STOP = new Pending(null);

    private final long window;
    private final BlockingQueue<Pending> queue = new LinkedBlockingQueue<>();
    private final Thread thread;
    private volatile State state = State.STARTING;
    private volatile String failure;
    private int maxTextureSize;

    private GlTextureWorker(long window) {
        this.window = window;
        this.thread = new Thread(this::run, "mcsb-texture-upload");
        this.thread.setDaemon(true);
    }

    /**
     * Creates the hidden shared context (same API, version and profile as {@code mainWindow}'s) and starts the thread.
     * Render (main) thread only: GLFW windows must be created there. The thread becomes {@link State#RUNNING} or
     * {@link State#FAILED} shortly after; this method does not wait for it.
     *
     * @return the worker, or {@code null} if the shared context could not be created
     */
    public static GlTextureWorker start(long mainWindow) {
        long previous = GLFW.glfwGetCurrentContext();
        long window = 0;
        try {
            GLFW.glfwDefaultWindowHints();
            for (int hint : new int[] { GLFW.GLFW_CLIENT_API, GLFW.GLFW_CONTEXT_CREATION_API,
                    GLFW.GLFW_CONTEXT_VERSION_MAJOR, GLFW.GLFW_CONTEXT_VERSION_MINOR, GLFW.GLFW_OPENGL_PROFILE,
                    GLFW.GLFW_OPENGL_FORWARD_COMPAT }) {
                GLFW.glfwWindowHint(hint, GLFW.glfwGetWindowAttrib(mainWindow, hint));
            }
            GLFW.glfwWindowHint(GLFW.GLFW_VISIBLE, GLFW.GLFW_FALSE);
            GLFW.glfwWindowHint(GLFW.GLFW_FOCUSED, GLFW.GLFW_FALSE);
            GLFW.glfwWindowHint(GLFW.GLFW_FOCUS_ON_SHOW, GLFW.GLFW_FALSE);
            window = GLFW.glfwCreateWindow(1, 1, "mcsb texture upload", 0, mainWindow);
        } catch (RuntimeException e) {
            LOGGER.warn("Could not create a shared GL context for texture uploads", e);
            window = 0;
        } finally {
            GLFW.glfwDefaultWindowHints();
            if (GLFW.glfwGetCurrentContext() != previous) {
                GLFW.glfwMakeContextCurrent(previous);
            }
        }
        if (window == 0) {
            return null;
        }
        keepOffTaskbar(window);
        GlTextureWorker worker = new GlTextureWorker(window);
        worker.thread.start();
        return worker;
    }

    /**
     * The window is created hidden and never shown, and taskbars, docks and Alt+Tab list only shown windows. As a
     * second guard it is hidden again if anything made it visible, and on Windows marked a tool window
     * ({@code WS_EX_TOOLWINDOW}, without {@code WS_EX_APPWINDOW}), which Windows never puts on the taskbar or in
     * Alt+Tab even when shown. Main thread.
     */
    static void keepOffTaskbar(long window) {
        if (GLFW.glfwGetWindowAttrib(window, GLFW.GLFW_VISIBLE) != GLFW.GLFW_FALSE) {
            GLFW.glfwHideWindow(window);
        }
        if (Platform.get() != Platform.WINDOWS) {
            return;
        }
        try {
            long hwnd = GLFWNativeWin32.glfwGetWin32Window(window);
            if (hwnd != 0) {
                long style = User32.GetWindowLongPtr(hwnd, User32.GWL_EXSTYLE);
                User32.SetWindowLongPtr(hwnd, User32.GWL_EXSTYLE,
                        (style | User32.WS_EX_TOOLWINDOW) & ~(long) User32.WS_EX_APPWINDOW);
            }
        } catch (RuntimeException | LinkageError e) {
            LOGGER.debug("Could not mark the texture upload window as a tool window", e);
        }
    }

    public State state() {
        return state;
    }

    /** Why the worker is {@link State#FAILED}, if it is. */
    public String failure() {
        return failure;
    }

    /**
     * Queues {@code image} for upload; ownership passes to the worker, which frees it after the upload (or on failure,
     * cancel or stop).
     */
    public Pending submit(DecodedImage image) {
        Pending pending = new Pending(image);
        if (state == State.FAILED || state == State.STOPPED) {
            pending.fail();
            return pending;
        }
        queue.add(pending);
        if (state == State.FAILED || state == State.STOPPED) { // raced with the thread's exit
            drainQueue();
        }
        return pending;
    }

    /** Stops the thread and waits up to {@code timeoutMillis} for it; queued uploads fail. Any thread. */
    public void stop(long timeoutMillis) {
        queue.add(STOP);
        try {
            thread.join(timeoutMillis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** Destroys the hidden window once the thread has ended. Render (main) thread only. */
    public void destroyWindow() {
        if (thread.isAlive()) {
            throw new IllegalStateException("worker thread still running");
        }
        GLFW.glfwDestroyWindow(window);
    }

    private void run() {
        try {
            GLFW.glfwMakeContextCurrent(window);
            GLCapabilities caps = GL.createCapabilities();
            if (!caps.OpenGL32 && !caps.GL_ARB_sync) {
                throw new IllegalStateException("fence sync objects are not supported");
            }
            maxTextureSize = GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE);
            state = State.RUNNING;
            LOGGER.info("Texture uploads run on a shared GL context ({})", GL11.glGetString(GL11.GL_RENDERER));
            while (true) {
                Pending pending = queue.take();
                if (pending == STOP) {
                    break;
                }
                upload(pending);
            }
            state = State.STOPPED;
        } catch (InterruptedException e) {
            state = State.STOPPED;
        } catch (RuntimeException | LinkageError e) {
            failure = e.toString();
            state = State.FAILED;
            LOGGER.warn("Texture upload thread failed", e);
        } finally {
            drainQueue();
            try {
                GL.setCapabilities(null);
                GLFW.glfwMakeContextCurrent(0);
            } catch (RuntimeException e) {
                LOGGER.debug("Could not release the upload context", e);
            }
        }
    }

    private void drainQueue() {
        Pending pending;
        while ((pending = queue.poll()) != null) {
            if (pending != STOP) {
                pending.fail();
            }
        }
    }

    /** Worker thread: allocates and fills one texture, then publishes it with a fence. */
    private void upload(Pending pending) {
        DecodedImage image = pending.image;
        try {
            if (pending.state.get() == Pending.CANCELLED) {
                return;
            }
            if (image.width() > maxTextureSize || image.height() > maxTextureSize) {
                LOGGER.warn("Texture {}x{} exceeds GL_MAX_TEXTURE_SIZE {}", image.width(), image.height(),
                        maxTextureSize);
                pending.fail();
                return;
            }
            int texture = GL11.glGenTextures();
            GL11.glBindTexture(GL11.GL_TEXTURE_2D, texture);
            // same parameters as TextureUtil.prepareImage(id, w, h) + nearest filtering (DynamicTexture's default)
            GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL12.GL_TEXTURE_MAX_LEVEL, 0);
            GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL12.GL_TEXTURE_MIN_LOD, 0);
            GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL12.GL_TEXTURE_MAX_LOD, 0);
            GL11.glTexParameterf(GL11.GL_TEXTURE_2D, GL14.GL_TEXTURE_LOD_BIAS, 0.0f);
            GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MIN_FILTER, GL11.GL_NEAREST);
            GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MAG_FILTER, GL11.GL_NEAREST);
            GL11.glPixelStorei(GL11.GL_UNPACK_ROW_LENGTH, 0);
            GL11.glPixelStorei(GL11.GL_UNPACK_SKIP_PIXELS, 0);
            GL11.glPixelStorei(GL11.GL_UNPACK_SKIP_ROWS, 0);
            GL11.glPixelStorei(GL11.GL_UNPACK_ALIGNMENT, 4);
            GL11.nglTexImage2D(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA, image.width(), image.height(), 0, GL11.GL_RGBA,
                    GL11.GL_UNSIGNED_BYTE, image.address());
            GL11.glBindTexture(GL11.GL_TEXTURE_2D, 0);
            int error = GL11.glGetError();
            while (GL11.glGetError() != GL11.GL_NO_ERROR) {
                // drain
            }
            if (error != GL11.GL_NO_ERROR) {
                LOGGER.warn("Texture upload failed with GL error 0x{}", Integer.toHexString(error));
                GL11.glDeleteTextures(texture);
                pending.fail();
                return;
            }
            long fence = GL32.glFenceSync(GL32.GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
            GL11.glFlush(); // the fence must reach the GPU before another context waits on it
            if (!pending.publish(texture, fence)) { // cancelled meanwhile: nobody will take it
                GL32.glDeleteSync(fence);
                GL11.glDeleteTextures(texture);
            }
        } finally {
            image.close();
        }
    }

    /** One queued texture. Poll it from the render thread. */
    public static final class Pending {
        public static final int NOT_READY = -1;
        public static final int FAILED = 0;

        private static final int QUEUED = 0;
        private static final int UPLOADED = 1;
        private static final int FAILED_STATE = 2;
        private static final int CANCELLED = 3;
        private static final int TAKEN = 4;

        private final DecodedImage image;
        private final AtomicInteger state = new AtomicInteger(QUEUED);
        private volatile int texture;
        private volatile long fence;

        private Pending(DecodedImage image) {
            this.image = image;
        }

        private boolean publish(int texture, long fence) {
            this.texture = texture;
            this.fence = fence;
            return state.compareAndSet(QUEUED, UPLOADED);
        }

        /** Marks a queued item failed (a cancelled one stays cancelled) and frees its image. */
        private void fail() {
            state.compareAndSet(QUEUED, FAILED_STATE);
            if (image != null) {
                image.close();
            }
        }

        /**
         * Render thread. @return the texture id once the GPU has finished it (the caller then owns it),
         * {@link #NOT_READY}, or {@link #FAILED} (also for every later call after a result was taken)
         */
        public int poll() {
            int s = state.get();
            if (s == QUEUED) {
                return NOT_READY;
            }
            if (s != UPLOADED) {
                return FAILED;
            }
            int wait = GL32.glClientWaitSync(fence, 0, 0);
            if (wait == GL32.GL_TIMEOUT_EXPIRED) {
                return NOT_READY;
            }
            GL32.glDeleteSync(fence);
            state.set(TAKEN);
            if (wait == GL32.GL_WAIT_FAILED) {
                LOGGER.warn("Waiting for an uploaded texture failed");
                return FAILED; // texture leaks rather than risk using an unfinished one
            }
            return texture;
        }

        /**
         * Abandons the texture: frees it via {@code deleter} if it is already uploaded (render thread), otherwise the
         * worker frees it. Idempotent; a no-op after a result was taken.
         */
        public void cancel(TextureDeleter deleter) {
            if (state.compareAndSet(QUEUED, CANCELLED)) {
                return; // the worker sees it and frees the image (and any texture it already made)
            }
            if (state.compareAndSet(UPLOADED, CANCELLED)) {
                GL32.glDeleteSync(fence);
                deleter.delete(texture);
            }
        }
    }
}
