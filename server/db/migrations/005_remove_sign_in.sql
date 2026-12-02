-- Photo Studio no longer has a sign-in: it only listens on this computer and is used by whoever is at it.
drop table if exists studio.auth_sessions;
drop table if exists studio.auth_account;
