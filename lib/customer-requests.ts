import { CustomerRequestStatus, CustomerRequestType } from "@/app/generated/prisma/enums";

// Customer requests: cancel a booking, ask for a refund, ask for help, complain.
// Words used in emails and on the website / admin.
export const REQUEST_TYPE_LABELS: Record<CustomerRequestType, string> = {
  CANCELLATION: "Cancellation request",
  REFUND: "Refund request",
  SUPPORT: "Support request",
  COMPLAINT: "Complaint",
};

export const REQUEST_STATUS_LABELS: Record<CustomerRequestStatus, string> = {
  OPEN: "received",
  IN_REVIEW: "being reviewed",
  APPROVED: "approved",
  REJECTED: "not approved",
  RESOLVED: "resolved",
  CLOSED: "closed",
};

// Requests that need a booking to refer to
export const NEEDS_ORDER: CustomerRequestType[] = [CustomerRequestType.CANCELLATION, CustomerRequestType.REFUND];

// How soon we promise a first answer (Complaints and Dispute Resolution Policy)
export const FIRST_REPLY_DAYS: Record<CustomerRequestType, number> = {
  CANCELLATION: 2,
  REFUND: 2,
  SUPPORT: 2,
  COMPLAINT: 5,
};
