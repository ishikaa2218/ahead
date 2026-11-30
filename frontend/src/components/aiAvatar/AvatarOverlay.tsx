import { AVATAR_STATE_LABEL, type AvatarState } from "./avatarState";

interface AvatarOverlayProps {
  state: AvatarState;
  questionNumber: number;
  totalQuestions: number;
  voiceOn: boolean;
  onToggleVoice: () => void;
  canReplay: boolean;
  onReplay: () => void;
}

function SpeakerIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" />
      {off ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />}
    </svg>
  );
}

function ReplayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" />
    </svg>
  );
}

/** Progress, status and voice controls layered over the interviewer tile. */
export function AvatarOverlay({
  state,
  questionNumber,
  totalQuestions,
  voiceOn,
  onToggleVoice,
  canReplay,
  onReplay,
}: AvatarOverlayProps) {
  const total = Math.max(0, totalQuestions || 0);
  const current = total ? Math.min(Math.max(questionNumber, 1), total) : Math.max(questionNumber, 1);
  const pct = total ? Math.round((current / total) * 100) : 0;

  return (
    <>
      {questionNumber > 0 && (
        <div className="aiav-progress" aria-label={`Question ${current}${total ? ` of ${total}` : ""}`}>
          <span className="aiav-progress__text">
            <span className="aiav-progress__long">Question </span>
            {current}
            {total ? <span className="aiav-progress__of"> / {total}</span> : null}
          </span>
          {total > 0 && (
            <span className="aiav-progress__bar" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </span>
          )}
        </div>
      )}

      <div className="aiav-actions">
        <button
          type="button"
          className="aiav-icon-btn"
          onClick={onReplay}
          disabled={!canReplay}
          title={voiceOn ? "Replay question" : "Turn the voice on to replay"}
          aria-label="Replay question"
        >
          <ReplayIcon />
        </button>
        <button
          type="button"
          className={`aiav-icon-btn ${voiceOn ? "" : "aiav-icon-btn--off"}`}
          onClick={onToggleVoice}
          title={voiceOn ? "Turn interviewer voice off" : "Turn interviewer voice on"}
          aria-label="Interviewer voice"
          aria-pressed={voiceOn}
        >
          <SpeakerIcon off={!voiceOn} />
        </button>
      </div>

      <div className={`aiav-chip aiav-chip--${state}`} aria-live="polite">
        <span className="aiav-chip__dot" aria-hidden="true" />
        {AVATAR_STATE_LABEL[state]}
      </div>
    </>
  );
}
