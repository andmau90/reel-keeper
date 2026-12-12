# ReelKeeper DSM 7 package (experimental)

This package targets DS218play (`rtd1296`, ARM64) with DSM 7 and Synology's
Node.js v22 package. It has not been installed or validated on a real DSM.
Back up existing ReelKeeper data before trying it. Do not point a first test at
your real media library.

## Security

The DSM menu entry is visible to administrators by default, but **the app and
its API have no authentication**. The app listens on HTTP port 3001 on all
interfaces. Anyone who can reach that port can read and modify the library and
use its API. DSM application privileges do not protect direct access. Restrict
the port to a trusted network with the DSM firewall. The internal API listens
on loopback port 3000. No HTTPS is provided by this package.
ReelKeeper enables automatic acceptance for scores strictly greater than 90%
by default; this can write metadata and move files. Disable automatic writes in
the application before using a real library if that behavior is not wanted.

The private environment file and logs are outside the web root, under the
DSM package's `var` directory. They are not served by the web gateway.
Application settings may still be changed through the existing unauthenticated
API. The TMDB token is never returned by the settings API.

## Build

On a Linux ARM64 machine compatible with the target NAS, with Node.js
22.13 or later within major version 22, pnpm 12.21.0, Python 3, tar, and
workspace dependencies already installed:

```sh
sh deploy/synology/build-spk.sh
```

The script builds the workspace, installs locked production dependencies into
an isolated temporary staging directory for the host architecture, checks that
the native SQLite binding loads, and creates
`reelkeeper-0.1.0-0001-rtd1296.spk` in the workspace root. It refuses to run on
Windows or non-ARM64 Linux. The resulting package is unsigned.

## Install and configure

Install Node.js v22 from Package Center first. Install the SPK manually through
Package Center. Edit the package's private
`/var/packages/ReelKeeper/var/reelkeeper.env` as a DSM administrator, setting
`MOVIE_LIBRARY_ROOT` and `TMDB_ACCESS_TOKEN`; retain owner-only permissions.
This file is shell syntax and must only be editable by trusted administrators.
Grant the ReelKeeper system internal user read/write permissions to the intended
library in DSM. Choose a dedicated test library first.

Start or stop the package through Package Center. The launcher writes service
and migration logs to `/var/packages/ReelKeeper/var/logs/reelkeeper.log`.
Application data and operation backups are stored separately under
`/var/packages/ReelKeeper/var/data`. The package does not delete these paths
explicitly during uninstall, but DSM may remove package-owned data; back it up
before uninstalling or upgrading. Existing installations and data are not
automatically imported.

The DSM shortcut opens an information page with a link to port 3001. Changing
the shortcut's visibility does not restrict that port. The package does **not**
yet offer DSM controls for individual environment values, logs, or autostart.
To disable automatic start on boot, set `REELKEEPER_AUTOSTART='false'` in the
private environment file; manual starts through Package Center remain enabled.
Use DSM Package Center for service lifecycle and inspect the protected file and
logs as an administrator. Verify startup after reboot on a test NAS before
relying on it.
