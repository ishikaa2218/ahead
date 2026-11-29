import { NavLink } from "react-router";
import "../stylesheets/interviewerManage.css";

const LINKS = [
  { to: "/interviewer-dashboard", label: "Interviews", end: true },
  { to: "/interviewer-dashboard/profile", label: "My Profile", end: false },
  { to: "/interviewer-dashboard/availability", label: "Manage Availability", end: false },
];

/** Section navigation shared by the interviewer dashboard pages. */
export function InterviewerNav() {
  return (
    <nav className="iv-nav" aria-label="Interviewer sections">
      {LINKS.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) => `iv-nav__link${isActive ? " is-active" : ""}`}
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  );
}
