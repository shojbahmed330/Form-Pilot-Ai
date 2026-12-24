# Local Windows Toolchain (H: drive)

**Status:** 2026-12-25. FormPilot's Windows-local runtime tools were copied from the C: user profile/system installs to `H:\FormPilotTools\` so the project survives a C: Windows reinstall. No production resources, hosted databases, or secrets were changed.

## Location: `H:\FormPilotTools\`

| Path | Contents | Source on C: |
|---|---|---|
| `H:\FormPilotTools\node-v26.13.0-win-x64\` | Portable Node.js `26.13.0` + npm | `C:\Users\rajsh\AppData\Local\FormPilotTools\node-v26.13.0-win-x64` |
| `H:\FormPilotTools\bin\pnpm.exe` | pnpm `12.27.0` native executable | `C:\Users\rajsh\AppData\Roaming\npm\node_modules\pnpm\pnpm.exe` |
| `H:\FormPilotTools\lib\supabase\` + `bin\supabase.cmd` | Supabase CLI `3.6.0` | `C:\Users\rajsh\AppData\Roaming\npm\node_modules\supabase` |
| `H:\FormPilotTools\pgsql\` | PostgreSQL `17.12` server/client binaries | `C:\Users\rajsh\AppData\Local\FormPilotTools\pgsql` |
| `H:\FormPilotTools\ms-playwright\` | Playwright Chromium/headless shell/ffmpeg matching `playwright@1.66.1` | `C:\Users\rajsh\AppData\Local\ms-playwright` |
| `H:\FormPilotTools\git\` | Portable Git for Windows `2.53.0` | `C:\Program Files\Git` |
| `H:\FormPilotTools\dev-env.ps1` | Dot-source script for current PowerShell session | created for H: |
| `H:\FormPilotTools\setup-windows.ps1` / `.cmd` | Registers H: paths in the current user's persistent PATH/`PLAYWRIGHT_BROWSERS_PATH` | created for H: |

The project itself (`H:\Form-Pilot-Ai\`), root `.env.local`, pnpm store (`H:\.pnpm-store\v11`), and all `node_modules` symlinks already reside on H: and were not on C:.

## Usage

Current PowerShell session:

```powershell
. .\scripts\use-local-toolchain.ps1
node --version      # v26.13.0
pnpm --version      # 12.27.0
psql --version      # 17.12
supabase --version  # 3.6.0
git --version
```

The script prepends `H:\FormPilotTools\node-v26.13.0-win-x64`, `bin`, `pgsql\bin`, and `git\cmd` to PATH and sets `PLAYWRIGHT_BROWSERS_PATH=H:\FormPilotTools\ms-playwright`.

After a Windows reinstall, run once:

```powershell
H:\FormPilotTools\setup-windows.cmd
```

Then open a new terminal. The project can also be activated per-shell without persistent changes using `. .\scripts\use-local-toolchain.ps1`.

## Verification

From `H:\Form-Pilot-Ai` after dot-sourcing the script:

```powershell
pnpm --filter @formpilot/shared typecheck
pnpm --filter @formpilot/api typecheck
pnpm --filter @formpilot/worker typecheck
pnpm --filter @formpilot/web typecheck
pnpm --filter @formpilot/worker test:run --maxWorkers=1
```

## Not migrated / notes

- `C:\Users\rajsh\teldrive\pgdata` is another project's running local PostgreSQL data directory on port 5433; it is not used by FormPilot and was left untouched.
- Docker Desktop and WSL storage remain on C:. The disposable local Supabase stack was not running and its state is not part of project runtime; the API is configured against hosted Supabase via root `.env.local` (never use a hosted service-role key in `VITE_`). Reinstall Docker Desktop only if `supabase start` is needed again.
- OpenCode desktop, GitHub login credentials, and other Windows user-profile apps are not portable; reinstall/sign in after Windows is reinstalled. Git can push once credentials are re-authenticated.
- `apps/web/.env.local` is still required for browser-safe `VITE_*` values; never put service-role or provider secrets there.
