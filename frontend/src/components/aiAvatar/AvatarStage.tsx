import { Component, Suspense, lazy, useState, type ReactNode } from "react";
import { speechLipSync } from "./lipSync";
import type { AvatarState } from "./avatarState";
import "../../stylesheets/aiAvatar.css";

// three.js and the model are only fetched when this stage actually mounts.
const ThreeAvatar = lazy(() => import("./ThreeAvatar"));

let webglSupport: boolean | null = null;

function hasWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    webglSupport = !!gl;
    (gl as WebGLRenderingContext | null)?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}

class AvatarErrorBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

interface AvatarStageProps {
  state: AvatarState;
  /** Shown while the 3D avatar loads, and permanently if WebGL or the model is unavailable. */
  fallback: ReactNode;
  variant?: "tile" | "compact";
  label?: string;
}

/**
 * Hosts the 3D interviewer. Falls back to the given 2D avatar when WebGL is
 * missing, the model can't be loaded, or the GPU context is lost.
 */
export function AvatarStage({ state, fallback, variant = "tile", label }: AvatarStageProps) {
  const [mode, setMode] = useState<"loading" | "ready" | "fallback">(() => (hasWebGL() ? "loading" : "fallback"));

  return (
    <div
      className={`aiav-stage aiav-stage--${variant} aiav-stage--${mode} aiav-state--${state}`}
      data-avatar-mode={mode}
      data-avatar-state={state}
      role="img"
      aria-label={label}
    >
      <div className="aiav-fallback" aria-hidden="true">
        {fallback}
      </div>
      {mode !== "fallback" && (
        <AvatarErrorBoundary onError={() => setMode("fallback")}>
          <Suspense fallback={null}>
            <ThreeAvatar
              state={state}
              lipSync={speechLipSync}
              onReady={() => setMode("ready")}
              onError={(err) => {
                console.warn("3D avatar unavailable, using 2D avatar:", err);
                setMode("fallback");
              }}
            />
          </Suspense>
        </AvatarErrorBoundary>
      )}
    </div>
  );
}
