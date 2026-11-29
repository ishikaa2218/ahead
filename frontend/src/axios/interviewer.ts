import { axiosInstance } from "./axiosInstance";

// ── Interviewer profile (interviewers table) ─────────────────────────────────

export interface InterviewerOwnProfile {
  interviewers_id: string;
  name: string;
  company_name: string;
  job_title: string;
  interview_title: string;
  description: string | null;
  experience_years: number | null;
  profile_image_url: string | null;
  status: "active" | "inactive";
}

export interface InterviewerProfileResponse {
  profile: InterviewerOwnProfile | null;
  account: { name: string; email: string } | null;
  isComplete: boolean;
}

export interface InterviewerProfilePayload {
  name: string;
  company_name: string;
  job_title: string;
  interview_title: string;
  description: string;
  experience_years: string;
  profile_image_url: string;
}

export async function getInterviewerProfile(): Promise<InterviewerProfileResponse> {
  const response = await axiosInstance.get<InterviewerProfileResponse>("/interviewer/profile");
  return response.data;
}

export async function saveInterviewerProfile(
  payload: InterviewerProfilePayload,
): Promise<InterviewerProfileResponse> {
  const response = await axiosInstance.post<InterviewerProfileResponse>("/interviewer/profile", payload);
  return response.data;
}

// ── Availability (interview_slots table) ─────────────────────────────────────

export interface InterviewerSlot {
  id: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  status: "available" | "booked" | "cancelled";
  is_booked: boolean;
  is_past: boolean;
}

export interface SlotPayload {
  slot_date: string;
  start_time: string;
  end_time: string;
}

export async function getInterviewerSlots(): Promise<InterviewerSlot[]> {
  const response = await axiosInstance.get<{ slots: InterviewerSlot[] }>("/interviewer/slots");
  return response.data.slots;
}

export async function addInterviewerSlot(payload: SlotPayload): Promise<InterviewerSlot> {
  const response = await axiosInstance.post<{ slot: InterviewerSlot }>("/interviewer/slots", payload);
  return response.data.slot;
}

export async function updateInterviewerSlot(id: string, payload: SlotPayload): Promise<InterviewerSlot> {
  const response = await axiosInstance.post<{ slot: InterviewerSlot }>(
    `/interviewer/slots/${encodeURIComponent(id)}/update`,
    payload,
  );
  return response.data.slot;
}

export async function removeInterviewerSlot(id: string): Promise<void> {
  await axiosInstance.post(`/interviewer/slots/${encodeURIComponent(id)}/remove`);
}
