import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import {
  getInterviewerInterviews,
  type InterviewerBooking,
  type InterviewerProfile,
} from "../axios/booking";
import { getApiErrorMessage } from "../axios/data";
import { useAuth } from "../context/useAuth";
import { AmbientLight } from "../components/ambient/AmbientLight";
import { AppHeader } from "../components/AppHeader";
import { useReveal } from "../components/useReveal";
import { InterviewerNav } from "../components/InterviewerNav";
import "../stylesheets/studentDashboard.css";
import "../stylesheets/interviewerDashboard.css";

type InterviewerTab = "upcoming" | "past";

interface StatusStyle {
  label: string;
  className: string;
}

const STATUS_STYLES: Record<string, StatusStyle> = {
  confirmed: { label: "Confirmed", className: "status--confirmed" },
  completed: { label: "Completed", className: "status--completed" },
  cancelled: { label: "Cancelled", className: "status--cancelled" },
};

function getStatusStyle(status: string): StatusStyle {
  return STATUS_STYLES[status] ?? { label: status, className: "status--default" };
}

function formatDate(value: string | null) {
  if (!value) return "Not set yet";
  const normalized = value.includes("T") ? value : `${value}T00:00:00`;
  return new Date(normalized).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatSlotTime(time: string | null) {
  if (!time) return "";
  const [hours, minutes] = time.split(":");
  const reference = new Date();
  reference.setHours(Number(hours), Number(minutes), 0, 0);
  return reference.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(minutes: number | null) {
  if (!minutes || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (!hours) return `${mins} min`;
  return mins ? `${hours} hr ${mins} min` : `${hours} hr`;
}

function parseSlotStart(slotDate: string | null, startTime: string | null): Date | null {
  if (!slotDate || !startTime) return null;
  const date = new Date(`${slotDate.split("T")[0]}T${startTime}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayParts(date: Date | null) {
  if (!date) return { day: "—", month: "" };
  return {
    day: date.toLocaleDateString("en-IN", { day: "numeric" }),
    month: date.toLocaleDateString("en-IN", { month: "short" }),
  };
}

function greetingFor(hour: number) {
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function safeLink(url: string | null) {
  if (!url) return null;
  return /^https?:\/\//i.test(url) ? url : null;
}

function BookingDetails({ interview }: { interview: InterviewerBooking }) {
  const linkedin = safeLink(interview.linkedin_url);
  const portfolio = safeLink(interview.portfolio_url);
  const resume = safeLink(interview.resume_url);

  return (
    <details className="iv-details">
      <summary>Interview details</summary>
      <dl className="iv-details__grid">
        <dt>Student</dt>
        <dd>{interview.student_name}</dd>
        <dt>Email</dt>
        <dd>
          <a href={`mailto:${interview.student_email}`}>{interview.student_email}</a>
        </dd>
        <dt>Role</dt>
        <dd>{interview.target_role}</dd>
        <dt>Domain · Level</dt>
        <dd>
          {interview.domain} · {interview.level}
        </dd>
        {interview.experience_years !== null && (
          <>
            <dt>Experience</dt>
            <dd>{interview.experience_years} years</dd>
          </>
        )}
        {linkedin && (
          <>
            <dt>LinkedIn</dt>
            <dd>
              <a href={linkedin} target="_blank" rel="noopener noreferrer">{linkedin}</a>
            </dd>
          </>
        )}
        {portfolio && (
          <>
            <dt>Portfolio</dt>
            <dd>
              <a href={portfolio} target="_blank" rel="noopener noreferrer">{portfolio}</a>
            </dd>
          </>
        )}
        {resume && (
          <>
            <dt>Resume</dt>
            <dd>
              <a href={resume} target="_blank" rel="noopener noreferrer">Open resume</a>
            </dd>
          </>
        )}
      </dl>
      <p className="iv-details__label">Job description</p>
      <p className="iv-details__text">{interview.job_description}</p>
      {interview.additional_information && (
        <>
          <p className="iv-details__label">Additional information</p>
          <p className="iv-details__text">{interview.additional_information}</p>
        </>
      )}
    </details>
  );
}

export function InterviewerDashboard() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const [activeTab, setActiveTab] = useState<InterviewerTab>("upcoming");
  const [profile, setProfile] = useState<InterviewerProfile | null>(null);
  const [upcoming, setUpcoming] = useState<InterviewerBooking[]>([]);
  const [past, setPast] = useState<InterviewerBooking[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isInterviewer = user?.role === "interviewer";

  useReveal([isLoading, activeTab]);

  useEffect(() => {
    if (!isInterviewer) return;
    let isActive = true;

    getInterviewerInterviews()
      .then((data) => {
        if (!isActive) return;
        setProfile(data.interviewer);
        setUpcoming(data.upcomingInterviews);
        setPast(data.pastInterviews);
      })
      .catch((err: unknown) => {
        if (!isActive) return;
        setError(getApiErrorMessage(err));
      })
      .finally(() => {
        if (!isActive) return;
        setIsLoading(false);
      });

    return () => {
      isActive = false;
    };
  }, [isInterviewer]);

  if (user && !isInterviewer) {
    return <Navigate to="/dashboard" replace />;
  }

  async function handleLogout() {
    navigate("/", { replace: true });

    try {
      await logout();
    } catch (error) {
      console.error("Logout failed:", error);
    }
  }

  const now = new Date();
  const firstName = user ? user.name.split(" ")[0] : "";
  const nextUp = upcoming[0] ?? null;
  const nextStart = nextUp ? parseSlotStart(nextUp.slot_date, nextUp.start_time) : null;
  const list = activeTab === "upcoming" ? upcoming : past;
  const profileIncomplete = Boolean(
    profile && !(profile.company_name && profile.job_title && profile.interview_title),
  );

  return (
    <div className="dashboard page">
      <AmbientLight scene="app" />
      <AppHeader crumb="Your scheduled interviews">
        {user && (
          <span className="app-header__greeting muted">
            Signed in as {user.name.split(" ")[0]}
          </span>
        )}
        <button
          type="button"
          className="btn btn--sm btn--ghost"
          onClick={handleLogout}
        >
          Log out
        </button>
      </AppHeader>

      <main id="main" className="dashboard-main wrap wrap--wide">
        <InterviewerNav />

        {profileIncomplete && (
          <p className="notice notice--info iv-notice" role="status">
            Your profile isn't complete yet. Students need your company, designation and area of expertise before they can book you.{" "}
            <Link to="/interviewer-dashboard/profile">Complete your profile →</Link>
          </p>
        )}

        <section className="dash-hero" aria-labelledby="dash-title">
          <div className="dash-hero__copy">
            <p className="eyebrow">{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p>
            <h1 id="dash-title" className="dash-hero__title serif">
              {greetingFor(now.getHours())}
              {firstName ? <>, <em>{firstName}.</em></> : "."}
            </h1>
            <p className="dash-hero__lede muted">
              {profile
                ? `Every Real Room interview students have booked with you${profile.company_name ? ` as ${profile.job_title}, ${profile.company_name}` : ""}.`
                : "Every Real Room interview students have booked with you."}
            </p>
          </div>

          <div
            className={`next-up ${nextUp ? "next-up--company" : "next-up--empty"}`}
            aria-live="polite"
            data-spotlight
            data-surface={nextUp ? "dark" : undefined}
          >
            {isLoading ? (
              <div className="next-up__loading">
                <div className="skeleton" style={{ height: 14, width: "40%" }} />
                <div className="skeleton" style={{ height: 32, width: "80%" }} />
                <div className="skeleton" style={{ height: 14, width: "60%" }} />
              </div>
            ) : nextUp ? (
              <>
                <p className="next-up__label">Next up</p>
                <h2 className="next-up__role">{nextUp.target_role}</h2>
                <p className="next-up__detail">
                  Real Room · with {nextUp.student_name}
                </p>
                <p className="next-up__line serif">
                  {nextStart
                    ? `${formatDate(nextUp.slot_date)} at ${formatSlotTime(nextUp.start_time)}.`
                    : "Time to be confirmed."}
                </p>
              </>
            ) : !profile && !error ? (
              <>
                <p className="next-up__label">Profile not set up yet</p>
                <h2 className="next-up__role serif">
                  Almost <em>there.</em>
                </h2>
                <p className="next-up__detail">
                  Set up your interviewer profile and add your availability so students can book you.
                </p>
                <div className="next-up__actions">
                  <Link to="/interviewer-dashboard/profile" className="btn btn--amber">
                    Set up your profile
                    <span className="btn__arrow" aria-hidden="true">→</span>
                  </Link>
                </div>
              </>
            ) : (
              <>
                <p className="next-up__label">Nothing scheduled</p>
                <h2 className="next-up__role serif">
                  No interviews <em>booked yet.</em>
                </h2>
                <p className="next-up__detail">
                  When a student books one of your slots and pays, it'll show up here
                  and in your inbox.
                </p>
              </>
            )}
          </div>
        </section>

        <div className="dashboard-tabs" role="tablist" aria-label="Your scheduled interviews">
          <button
            type="button"
            role="tab"
            id="tab-upcoming"
            aria-selected={activeTab === "upcoming"}
            aria-controls="panel-interviews"
            className={`dashboard-tab dashboard-tab--real ${activeTab === "upcoming" ? "active" : ""}`}
            onClick={() => setActiveTab("upcoming")}
          >
            <span className="dashboard-tab__room">Real Room</span>
            <span className="dashboard-tab__name">Upcoming</span>
            <span className="dashboard-tab__count">{upcoming.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            id="tab-past"
            aria-selected={activeTab === "past"}
            aria-controls="panel-interviews"
            className={`dashboard-tab ${activeTab === "past" ? "active" : ""}`}
            onClick={() => setActiveTab("past")}
          >
            <span className="dashboard-tab__room">Real Room</span>
            <span className="dashboard-tab__name">Past</span>
            <span className="dashboard-tab__count">{past.length}</span>
          </button>
        </div>

        {error && (
          <p className="notice notice--error dashboard-error" role="alert">
            {error}
          </p>
        )}

        <section
          id="panel-interviews"
          role="tabpanel"
          aria-labelledby={activeTab === "upcoming" ? "tab-upcoming" : "tab-past"}
          className="dashboard-panel"
          key={activeTab}
        >
          {isLoading ? (
            <div className="waiting">
              <span className="breath" aria-hidden="true"><span /><span /><span /></span>
              <p>One moment — pulling these up…</p>
            </div>
          ) : list.length === 0 ? (
            <div className="dashboard-empty dashboard-empty--real">
              <p className="serif dashboard-empty__title">
                {activeTab === "upcoming" ? "No upcoming interviews." : "No past interviews yet."}
              </p>
              <p className="muted">
                {activeTab === "upcoming"
                  ? "Confirmed, paid bookings appear here as soon as a student books you."
                  : "Interviews move here once they're done."}
              </p>
            </div>
          ) : (
            <ul className="dashboard-list">
              {list.map((interview, index) => {
                const status = getStatusStyle(interview.status);
                const when = dayParts(parseSlotStart(interview.slot_date, interview.start_time));
                const duration = formatDuration(interview.duration_minutes);

                return (
                  <li
                    key={interview.id}
                    className="dashboard-row dashboard-row--real"
                    data-reveal
                    style={{ ["--i" as string]: Math.min(index, 6) }}
                  >
                    <div className="dashboard-row__date" aria-hidden="true">
                      <span className="dashboard-row__day">{when.day}</span>
                      <span className="dashboard-row__month">{when.month}</span>
                    </div>

                    <div className="dashboard-row__main">
                      <h3>{interview.target_role}</h3>

                      <p className="dashboard-row__interviewer">
                        With {interview.student_name} · {interview.student_email}
                      </p>

                      <p className="dashboard-row__domain">
                        {interview.domain} · {interview.level}
                      </p>

                      <p className="dashboard-row__meta">
                        {`${formatDate(interview.slot_date)} · ${formatSlotTime(interview.start_time)}${interview.end_time ? ` – ${formatSlotTime(interview.end_time)}` : ""}${duration ? ` (${duration})` : ""}`}
                      </p>

                      <p className="dashboard-row__applied">
                        Booked {formatDate(interview.created_at)}
                      </p>

                      <BookingDetails interview={interview} />
                    </div>

                    <div className="dashboard-row__actions">
                      <span className={`status ${status.className}`}>
                        {status.label}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
