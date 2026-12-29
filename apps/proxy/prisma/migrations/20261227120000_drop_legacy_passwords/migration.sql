-- Passwords from before Better Auth, in an unknown format. Asc has only Google and GitHub, so
-- nothing reads them and a leak could only do harm. This cannot be undone.
ALTER TABLE "User" DROP COLUMN IF EXISTS "password";
