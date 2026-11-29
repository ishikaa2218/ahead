import { useEffect, useState } from "react";
import type { SubmitEvent } from "react";
import { getApiErrorMessage } from "../axios/data";
import {
  getInterviewerProfile,
  saveInterviewerProfile,
  type InterviewerProfilePayload,
  type InterviewerProfileResponse,
} from "../axios/interviewer";
import { InterviewerShell } from "../components/InterviewerShell";

const EMPTY_FORM: InterviewerProfilePayload = {
  name: "",
  company_name: "",
  job_title: "",
  interview_title: "",
  description: "",
  experience_years: "",
  profile_image_url: "",
};

function toForm(data: InterviewerProfileResponse): InterviewerProfilePayload {
  const p = data.profile;
  return {
    name: p?.name || data.account?.name || "",
    company_name: p?.company_name ?? "",
    job_title: p?.job_title ?? "",
    interview_title: p?.interview_title ?? "",
    description: p?.description ?? "",
    experience_years: p?.experience_years === null || p?.experience_years === undefined ? "" : String(p.experience_years),
    profile_image_url: p?.profile_image_url ?? "",
  };
}

export function InterviewerProfile() {
  const [form, setForm] = useState<InterviewerProfilePayload>(EMPTY_FORM);
  const [data, setData] = useState<InterviewerProfileResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    let isActive = true;
    getInterviewerProfile()
      .then((result) => {
        if (!isActive) return;
        setData(result);
        setForm(toForm(result));
      })
      .catch((err: unknown) => {
        if (isActive) setError(getApiErrorMessage(err));
      })
      .finally(() => {
        if (isActive) setIsLoading(false);
      });
    return () => {
      isActive = false;
    };
  }, []);

  function update<K extends keyof InterviewerProfilePayload>(key: K, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSuccess(null);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const missing = (
      [
        ["name", "Full name"],
        ["company_name", "Company"],
        ["job_title", "Current designation"],
        ["interview_title", "Area of expertise"],
      ] as const
    ).find(([key]) => !form[key].trim());
    if (missing) {
      setError(`${missing[1]} is required.`);
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveInterviewerProfile(form);
      setData(result);
      setForm(toForm(result));
      setSuccess("Profile saved.");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }

  const status = data?.profile?.status;

  return (
    <InterviewerShell crumb="My profile">
      <section className="iv-head" aria-labelledby="profile-title">
        <p className="eyebrow">My profile</p>
        <h1 id="profile-title" className="iv-head__title serif">
          How students <em>see you.</em>
        </h1>
        <p className="muted">
          Students read this when they choose who to book. Fields marked optional can be left blank.
        </p>
      </section>

      {isLoading ? (
        <div className="waiting">
          <span className="breath" aria-hidden="true"><span /><span /><span /></span>
          <p>One moment — pulling up your profile…</p>
        </div>
      ) : (
        <>
          {data && !data.isComplete && (
            <p className="notice notice--info iv-notice" role="status">
              Your profile isn't complete yet. Add your company, designation and area of expertise so students know who they're booking.
            </p>
          )}
          {data?.isComplete && status === "inactive" && (
            <p className="notice notice--info iv-notice" role="status">
              Your profile is with the Ahead team for review. Students will see you and your open slots once it's approved.
            </p>
          )}
          {data?.isComplete && status === "active" && (
            <p className="notice notice--success iv-notice" role="status">
              Your profile is live. Students can see it and book your open slots.
            </p>
          )}

          <div className="iv-card">
            <form className="iv-form" onSubmit={handleSubmit} noValidate>
              <div className="field">
                <label className="field__label" htmlFor="pf-name">Full name</label>
                <input id="pf-name" className="input" type="text" maxLength={100} required
                  value={form.name} onChange={(e) => update("name", e.target.value)} />
              </div>

              <div className="field">
                <label className="field__label" htmlFor="pf-email">Email</label>
                <input id="pf-email" className="input" type="email" readOnly
                  value={data?.account?.email ?? ""} aria-describedby="pf-email-hint" />
                <p className="field__hint" id="pf-email-hint">Your login email. It isn't shown to students.</p>
              </div>

              <div className="field">
                <label className="field__label" htmlFor="pf-company">Company</label>
                <input id="pf-company" className="input" type="text" maxLength={150} required
                  placeholder="e.g. Google" value={form.company_name}
                  onChange={(e) => update("company_name", e.target.value)} />
              </div>

              <div className="field">
                <label className="field__label" htmlFor="pf-title">Current designation</label>
                <input id="pf-title" className="input" type="text" maxLength={150} required
                  placeholder="e.g. Senior Software Engineer" value={form.job_title}
                  onChange={(e) => update("job_title", e.target.value)} />
              </div>

              <div className="field">
                <label className="field__label" htmlFor="pf-expertise">Area of expertise</label>
                <input id="pf-expertise" className="input" type="text" maxLength={200} required
                  placeholder="e.g. Frontend system design" value={form.interview_title}
                  onChange={(e) => update("interview_title", e.target.value)} aria-describedby="pf-expertise-hint" />
                <p className="field__hint" id="pf-expertise-hint">Shown on your card as the kind of interview you take.</p>
              </div>

              <div className="field">
                <label className="field__label" htmlFor="pf-years">
                  Years of experience
                  <span className="field__optional">optional</span>
                </label>
                <input id="pf-years" className="input" type="number" min={0} max={60} step={0.5}
                  inputMode="decimal" value={form.experience_years}
                  onChange={(e) => update("experience_years", e.target.value)} />
              </div>

              <div className="field iv-form__full">
                <label className="field__label" htmlFor="pf-summary">
                  Professional summary
                  <span className="field__optional">optional</span>
                </label>
                <textarea id="pf-summary" className="textarea" rows={5} maxLength={2000}
                  placeholder="A few lines on your background, the teams you've worked in and what you look for in an interview."
                  value={form.description} onChange={(e) => update("description", e.target.value)} />
              </div>

              <div className="field iv-form__full">
                <label className="field__label" htmlFor="pf-photo">
                  Profile photo URL
                  <span className="field__optional">optional</span>
                </label>
                <input id="pf-photo" className="input" type="url" maxLength={500}
                  placeholder="https://…" value={form.profile_image_url}
                  onChange={(e) => update("profile_image_url", e.target.value)} />
              </div>

              <div className="iv-form__actions">
                <button type="submit" className="btn" disabled={isSaving}>
                  {isSaving ? "Saving…" : "Save profile"}
                </button>
                {success && <p className="notice notice--success" role="status">{success}</p>}
                {error && <p className="notice notice--error" role="alert">{error}</p>}
              </div>
            </form>
          </div>
        </>
      )}
    </InterviewerShell>
  );
}
