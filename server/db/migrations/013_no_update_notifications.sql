-- A new version is shown by the "Update available" button in the header, not as notifications: clear the
-- old "vX is ready. Settings → Updates to install it." ones, which pile up and go out of date.
delete from studio.notifications where kind = 'update';
