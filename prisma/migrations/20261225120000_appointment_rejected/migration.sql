-- An admin can reject an appointment request (admin approval)
ALTER TYPE "AppointmentStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
