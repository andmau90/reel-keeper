# ReelKeeper DSM 7 package (experimental)

This package targets DS218play (`rtd1296`, ARM64) with DSM 7 and Synology's
Node.js v22 package. It has not been installed or validated on a real DSM.
Back up existing ReelKeeper data before trying it. Do not point a first test at
your real media library.

## Security

The DSM menu entry is visible to administrators by default. The app listens on
HTTP port 3001 on all interfaces. **Unless `REELKEEPER_ACCESS_PASSWORD` (8 or
more characters) is set in the private `reelkeeper.env`, the app and its API
have no authentication**, and the launcher logs a warning at startup. With the
variable set, every route except the internal health check requires HTTP Basic
authentication (any user name, that password); the connection is still plain
HTTP, so use it only on a trusted network. Anyone who can reach an
unprotected port can read and modify the library and use its API. DSM
application privileges do not protect direct access. Restrict
the port to a trusted network with the DSM firewall. The internal API listens
on loopback port 3000. No HTTPS is provided by this package.
ReelKeeper enables automatic acceptance for scores strictly greater than 90%
by default; this can write metadata and move files. Disable automatic writes in
the application before using a real library if that behavior is not wanted.

The private environment file, package settings, and logs are outside the web
root, under the DSM package's `var` directory. The administration API allows
anyone who can reach the app to change settings and view recent logs. The TMDB
token is never returned by the settings API; known current token values are
redacted from log output.

## Build

On any machine (Windows, macOS or Linux) with Node.js 22.13 or later within
major version 22 or newer, pnpm 12.21.0, and workspace dependencies installed:

```sh
pnpm spk
```

The script builds the workspace, installs locked production dependencies into
an isolated temporary staging directory, and creates
`reelkeeper-<version>-rtd1296.spk` in the workspace root (`--out <file>`,
`--skip-build` and `--force` are available). `better-sqlite3` ships prebuilt
binaries, so the package carries only the Linux ARM64 ones (checked to be a
valid ARM64 ELF); no cross-compiler or ARM host is needed, and the binary
cannot be loaded at build time. The archives are written by the script itself,
so it does not depend on the host's `tar`. A `version.json` with package,
server, web and build information is embedded. The resulting package is
unsigned.

## Install and configure

Install Node.js v22 from Package Center first. Install the SPK manually through
Package Center. Open `http://<NAS>:3001/package-admin` (also linked from
`/webman/3rdparty/ReelKeeper/index.html`) and
provide `MOVIE_LIBRARY_ROOT` and the TMDB token (and optionally a separate TV
series root, otherwise series share the movie folder). The administration page works
even before the backend has been configured; it saves settings outside the
public web directory and restarts the backend. The legacy package environment
file `/var/packages/ReelKeeper/var/reelkeeper.env` remains available to trusted
administrators and must not be writable by other users.
Grant the ReelKeeper system internal user read/write permissions to the intended
library in DSM. Choose a dedicated test library first.

Start or stop the package through Package Center. The launcher writes service
and migration logs to `/var/packages/ReelKeeper/var/logs/reelkeeper.log`.
Application data and operation backups are stored separately under
`/var/packages/ReelKeeper/var/data`. The package does not delete these paths
explicitly during uninstall, but DSM may remove package-owned data; back it up
before uninstalling or upgrading. Existing installations and data are not
automatically imported.

The DSM main-menu icon opens a native DSM window (`ui/reelkeeper.js`) for
administrators only, with tabs for status and module versions, settings
(library root, TMDB token, autostart), and the recent log, plus restart and an
"Apri interfaccia web" button that opens the web UI on port 3001 in a new tab.
The window talks to the package through `ui/reelkeeper.cgi`
(`dsm-bridge.mjs`), which requires a valid DSM administrator session and
forwards only status, log, save and restart to the loopback admin API. DSM
refuses to frame other origins, so the web UI itself cannot be embedded. Other
`reelkeeper.env` values are not editable from the window. The administration
page remains reachable at `/package-admin` on port 3001. Changing the icon's
visibility does not restrict that port. The administration page changes the library root, TMDB
token and autostart, shows backend status, package/server/client versions and
recent logs, can restart the backend on its own, and requests explicit
confirmation before saving and restarting the backend. Other existing server
settings remain in ReelKeeper's Settings page or the private environment file.
Saved ReelKeeper runtime overrides can take precedence over environment values;
changing an already populated library is subject to the existing database-root
binding. Start or stop the whole package through Package Center. Verify startup
after reboot on a test NAS before relying on it.
