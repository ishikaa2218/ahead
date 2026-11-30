export type AvatarState = "idle" | "speaking" | "listening" | "thinking" | "evaluating";

/**
 * Maps the interview page's existing turn states onto the avatar's states.
 * Read-only: the interview flow itself is not changed by the avatar.
 */
export function toAvatarState(turnState: string, isSpeaking: boolean): AvatarState {
  if (isSpeaking || turnState === "ai-speaking") return "speaking";
  switch (turnState) {
    case "recording":
      return "listening";
    case "transcribing":
    case "ai-thinking":
    case "loading":
      return "thinking";
    case "session-ended":
    case "evaluating":
    case "done":
      return "evaluating";
    default:
      return "idle";
  }
}

export const AVATAR_STATE_LABEL: Record<AvatarState, string> = {
  idle: "Your turn",
  speaking: "Speaking",
  listening: "Listening",
  thinking: "Thinking",
  evaluating: "Evaluating",
};
