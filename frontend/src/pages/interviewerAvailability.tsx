import { useEffect, useState } from "react";
import type { SubmitEvent } from "react";
import { Link } from "react-router";
import { getApiErrorMessage } from "../axios/data";
import {
  addInterviewerSlot,
  getInterviewerProfile,
  getInterviewerSlots,
  removeInterviewerSlot,
  updateInterviewerSlot,
  type InterviewerSlot,
  type SlotPayload,
} from "../axios/interviewer";
import { InterviewerShell } from "../components/InterviewerShell";

const EMPTY_SLOT: SlotPayload = { slot_date: "", start_time: "", end_time: "" };

function todayInIndia() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}

function minutesBetween(start: string, end: string) {
  if (!start || !end) return null;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}

function formatDuration(minutes: number | null) {
  if (minutes === null || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

function formatTime(time: string) {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function formatDate(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function dayParts(date: string) {
  const d = new Date(`${date}T00:00:00`);
  return {
    day: d.toLocaleDateString("en-IN", { day: "numeric" }),
    month: d.toLocaleDateString("en-IN", { month: "short" }),
  };
}

function validateSlot(slot: SlotPayload): string | null {
  if (!slot.slot_date) return "Choose a date.";
  if (!slot.start_time || !slot.end_time) return "Choose a start and end time.";
  const minutes = minutesBetween(slot.start_time, slot.end_time);
  if (minutes === null || minutes <= 0) return "End time must be after the start time.";
  if (minutes < 15) return "A slot must be at least 15 minutes long.";
  if (minutes > 480) return "A slot can be at most 8 hours long.";
  return null;
}

function SlotFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: SlotPayload;
  onChange: (next: SlotPayload) => void;
}) {
  return (
    <>
      <div className="field">
        <label className="field__label" htmlFor={`${idPrefix}-date`}>Date</label>
        <input id={`${idPrefix}-date`} className="input" type="date" min={todayInIndia()} required
          value={value.slot_date} onChange={(e) => onChange({ ...value, slot_date: e.target.value })} />
      </div>
      <div className="field">
        <label className="field__label" htmlFor={`${idPrefix}-start`}>Start time</label>
        <input id={`${idPrefix}-start`} className="input" type="time" step={300} required
          value={value.start_time} onChange={(e) => onChange({ ...value, start_time: e.target.value })} />
      </div>
      <div className="field">
        <label className="field__label" htmlFor={`${idPrefix}-end`}>End time</label>
        <input id={`${idPrefix}-end`} className="input" type="time" step={300} required
          value={value.end_time} onChange={(e) => onChange({ ...value, end_time: e.target.value })} />
      </div>
    </>
  );
}

export function InterviewerAvailability() {
  const [slots, setSlots] = useState<InterviewerSlot[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [profileState, setProfileState] = useState<"complete" | "incomplete" | "inactive" | null>(null);
  const [newSlot, setNewSlot] = useState<SlotPayload>(EMPTY_SLOT);
  const [isAdding, setIsAdding] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<SlotPayload>(EMPTY_SLOT);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    let isActive = true;
    Promise.all([getInterviewerSlots(), getInterviewerProfile()])
      .then(([slotList, profile]) => {
        if (!isActive) return;
        setSlots(slotList);
        setProfileState(!profile.isComplete ? "incomplete" : profile.profile?.status === "active" ? "complete" : "inactive");
      })
      .catch((err: unknown) => {
        if (isActive) setNotice({ kind: "error", text: getApiErrorMessage(err) });
      })
      .finally(() => {
        if (isActive) setIsLoading(false);
      });
    return () => {
      isActive = false;
    };
  }, []);

  function sortSlots(list: InterviewerSlot[]) {
    return [...list].sort((a, b) => `${a.slot_date}${a.start_time}`.localeCompare(`${b.slot_date}${b.start_time}`));
  }

  async function handleAdd(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    const problem = validateSlot(newSlot);
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    setIsAdding(true);
    try {
      const slot = await addInterviewerSlot(newSlot);
      setSlots((prev) => sortSlots([...prev, slot]));
      setNewSlot({ ...EMPTY_SLOT, slot_date: newSlot.slot_date });
      setNotice({ kind: "success", text: `Added ${formatDate(slot.slot_date)}, ${formatTime(slot.start_time)} – ${formatTime(slot.end_time)}.` });
    } catch (err: unknown) {
      setNotice({ kind: "error", text: getApiErrorMessage(err) });
    } finally {
      setIsAdding(false);
    }
  }

  function startEdit(slot: InterviewerSlot) {
    setEditingId(slot.id);
    setEditValue({ slot_date: slot.slot_date, start_time: slot.start_time, end_time: slot.end_time });
    setConfirmRemoveId(null);
    setRowError(null);
  }

  async function saveEdit(id: string) {
    const problem = validateSlot(editValue);
    if (problem) {
      setRowError({ id, text: problem });
      return;
    }
    setBusyId(id);
    setRowError(null);
    try {
      const updated = await updateInterviewerSlot(id, editValue);
      setSlots((prev) => sortSlots(prev.map((s) => (s.id === id ? updated : s))));
      setEditingId(null);
      setNotice({ kind: "success", text: "Slot updated." });
    } catch (err: unknown) {
      setRowError({ id, text: getApiErrorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function confirmRemove(id: string) {
    setBusyId(id);
    setRowError(null);
    try {
      await removeInterviewerSlot(id);
      setSlots((prev) => prev.filter((s) => s.id !== id));
      setConfirmRemoveId(null);
      setNotice({ kind: "success", text: "Slot removed." });
    } catch (err: unknown) {
      setRowError({ id, text: getApiErrorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  const available = slots.filter((s) => !s.is_past && !s.is_booked);
  const booked = slots.filter((s) => !s.is_past && s.is_booked);
  const past = slots.filter((s) => s.is_past).reverse();
  const newDuration = formatDuration(minutesBetween(newSlot.start_time, newSlot.end_time));

  function renderRow(slot: InterviewerSlot, index: number) {
    const when = dayParts(slot.slot_date);
    const editable = !slot.is_past && !slot.is_booked && slot.status === "available";
    const isEditing = editingId === slot.id;
    const statusLabel = slot.is_past
      ? slot.is_booked ? "Interviewed" : "Past"
      : slot.is_booked ? "Booked" : "Open";
    const statusClass = slot.is_booked ? "status--confirmed" : slot.is_past ? "status--completed" : "status--pending";

    return (
      <li key={slot.id} className="dashboard-row iv-slot-row" style={{ ["--i" as string]: Math.min(index, 6) }}>
        <div className="dashboard-row__date" aria-hidden="true">
          <span className="dashboard-row__day">{when.day}</span>
          <span className="dashboard-row__month">{when.month}</span>
        </div>

        <div className="dashboard-row__main">
          <h3>{formatTime(slot.start_time)} – {formatTime(slot.end_time)}</h3>
          <p className="dashboard-row__meta">
            {formatDate(slot.slot_date)} · {formatDuration(slot.duration_minutes)}
          </p>
        </div>

        <div className="dashboard-row__actions">
          <span className={`status ${statusClass}`}>{statusLabel}</span>
          {editable && !isEditing && confirmRemoveId !== slot.id && (
            <>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => startEdit(slot)}>Edit</button>
              <button type="button" className="btn btn--sm btn--ghost"
                onClick={() => { setConfirmRemoveId(slot.id); setEditingId(null); setRowError(null); }}>
                Remove
              </button>
            </>
          )}
          {confirmRemoveId === slot.id && (
            <>
              <span className="iv-slot-note">Remove this slot?</span>
              <button type="button" className="btn btn--sm" disabled={busyId === slot.id}
                onClick={() => confirmRemove(slot.id)}>
                {busyId === slot.id ? "Removing…" : "Yes, remove"}
              </button>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setConfirmRemoveId(null)}>Keep</button>
            </>
          )}
          {slot.is_booked && !slot.is_past && (
            <span className="iv-slot-note">A student has booked this slot, so it can't be changed or removed.</span>
          )}
        </div>

        {isEditing && (
          <div className="iv-slot-row__edit">
            <div className="iv-slot-form">
              <SlotFields idPrefix={`edit-${slot.id}`} value={editValue} onChange={setEditValue} />
              <div className="iv-form__actions">
                <button type="button" className="btn btn--sm" disabled={busyId === slot.id} onClick={() => saveEdit(slot.id)}>
                  {busyId === slot.id ? "Saving…" : "Save"}
                </button>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => { setEditingId(null); setRowError(null); }}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
        {rowError?.id === slot.id && (
          <p className="notice notice--error iv-slot-row__edit" role="alert">{rowError.text}</p>
        )}
      </li>
    );
  }

  function renderGroup(title: string, list: InterviewerSlot[], empty: string) {
    return (
      <section aria-label={title}>
        <h2 className="iv-section-title">{title} <span>{list.length}</span></h2>
        {list.length === 0 ? (
          <p className="iv-empty">{empty}</p>
        ) : (
          <ul className="dashboard-list">{list.map(renderRow)}</ul>
        )}
      </section>
    );
  }

  return (
    <InterviewerShell crumb="Manage availability">
      <section className="iv-head" aria-labelledby="availability-title">
        <p className="eyebrow">Manage availability</p>
        <h1 id="availability-title" className="iv-head__title serif">
          When you're <em>free to interview.</em>
        </h1>
        <p className="muted">Add the times you can take a Real Room interview. All times are in IST.</p>
      </section>

      {profileState === "incomplete" && (
        <p className="notice notice--info iv-notice" role="status">
          Students only see your slots once your profile is complete and approved.
          <Link to="/interviewer-dashboard/profile" className="iv-notice-link">Complete your profile →</Link>
        </p>
      )}
      {profileState === "inactive" && (
        <p className="notice notice--info iv-notice" role="status">
          Your profile is with the Ahead team for review. Students will see these slots once it's approved.
        </p>
      )}

      <div className="iv-card">
        <h2 className="iv-card__title">Add a slot</h2>
        <form className="iv-slot-form" onSubmit={handleAdd} noValidate>
          <SlotFields idPrefix="new" value={newSlot} onChange={(v) => { setNewSlot(v); setNotice(null); }} />
          <button type="submit" className="btn" disabled={isAdding}>
            {isAdding ? "Adding…" : "Add slot"}
          </button>
          {newDuration && <p className="iv-slot-form__duration">Duration: {newDuration}</p>}
        </form>
        {notice && (
          <p className={`notice notice--${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} style={{ marginTop: "var(--s-4)" }}>
            {notice.text}
          </p>
        )}
      </div>

      {isLoading ? (
        <div className="waiting">
          <span className="breath" aria-hidden="true"><span /><span /><span /></span>
          <p>One moment — pulling up your slots…</p>
        </div>
      ) : (
        <>
          {renderGroup("Open slots", available, "No open slots yet. Add one above.")}
          {renderGroup("Booked", booked, "No upcoming bookings.")}
          {renderGroup("Past", past, "Nothing here yet.")}
        </>
      )}
    </InterviewerShell>
  );
}
