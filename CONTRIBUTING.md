# Contributing to OverSeek v2

First off, thanks for taking the time to contribute! ❤️

All types of contributions are encouraged and valued. See the [Table of Contents](#table-of-contents) for different ways to help and details about how this project handles them. Please make sure to read the relevant section before making your contribution. It will make it a lot easier for us maintainers and smooth out the experience for all involved. The community looks forward to your contributions.

## Table of Contents

- [I Have a Question](#i-have-a-question)
- [I Want To Contribute](#i-want-to-contribute)
  - [Reporting Bugs](#reporting-bugs)
  - [Suggesting Enhancements](#suggesting-enhancements)
  - [Your First Code Contribution](#your-first-code-contribution)
- [Development Environment](#development-environment)

## I Have a Question

> If you want to ask a question, we assume that you have read the available [Documentation](README.md).

Before you ask a question, it is best to search for existing [Issues](https://github.com/MerlinStacks/overseek/issues) that might help you. In case you have found a suitable issue and still need clarification, you can write your question in this issue. It is also advisable to search the internet for answers first.

## I Want To Contribute

### Reporting Bugs

#### Before Submitting a Bug Report

A good bug report shouldn't leave others needing to chase you up for more information. Therefore, we ask you to investigate carefully, collect information and describe the issue in detail in your report. Please complete the following steps in advance to help us fix any potential bug as fast as possible.

- **Make sure that you are using the latest version.**
- **Determine if your bug is really a bug and not an error on your side e.g. using incompatible environment components/versions.**
- **Collect information about the bug:**
  - Stack trace (Traceback)
  - OS, Platform and Version (Windows, Linux, macOS, x86, ARM)
  - Version of the interpreter, compiler, SDK, runtime environment, package manager, depending on what seems relevant.
  - Possibly your input and the output
  - Can you reliably reproduce the issue? And can you also reproduce it with older versions?

### Suggesting Enhancements

This section guides you through submitting an enhancement suggestion for OverSeek v2, **including completely new features and minor improvements to existing functionality**. Following these guidelines will help maintainers and the community to understand your suggestion and find related suggestions.

### Your First Code Contribution

1. Fork the project.
2. Create a branch (`git checkout -b feature/AmazingFeature`).
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`).
4. Push to the branch (`git push origin feature/AmazingFeature`).
5. Open a Pull Request.

## Development Environment

To contribute code, please ensure your environment matches our "Iron Core" stack:

- **Node.js**: v22.x or higher (Required for Prisma 7)
- **Database**: PostgreSQL 17+ (with pgvector extension)
- **Search**: Elasticsearch 9.x
- **Cache**: Redis 7+
- **Backend Framework**: Fastify 5.x (We no longer use Express)
- **Frontend Framework**: React 19.x with Vite

### Getting Started

```bash
git clone https://github.com/MerlinStacks/overseek.git
cd overseek
npm install
cp stack.env.example stack.env
# Create the database and set DATABASE_URL, JWT_SECRET and service settings in server/.env.
npm run build:packages
npm run db:generate
npm run db:migrate
npm run dev
```

Use the [startup migration wrapper](docs/migration-history-repair.md#fresh-databases)
for a new database. `prisma migrate dev` also replays the incomplete historical
chain in a shadow database and is not a supported bootstrap path.

> **Docker users:** If running the full stack with Docker Compose, create the proxy network first: `docker network create proxy-net`

Please run `npm run lint` before submitting PRs to ensure your code follows our ESLint 9 Flat Config standards.

### WordPress release packaging

Use the existing `server/scripts/build_plugin.js` packager; do not ZIP the source
directory directly. It includes runtime classes, blocks, assets, templates,
translations, the customer README and root MIT license, while excluding test/native
fixtures, developer docs, tooling, dependencies, secrets and temporary files.
The current `vendor/` tree is development-only coding-standard tooling.

```sh
node --test server/scripts/tests/plugin-package.test.js
node server/scripts/build_plugin.js --output-dir /tmp/opencode/overseek-release/candidate-2.23.0 --lint
```

Verify the output parent first. Requires Node, ZIP (PowerShell on Windows), Python 3
and PHP for `--lint`. The default output remains `server/uploads/plugins` for
existing callers; that ZIP is tracked, so use the explicit candidate directory for
local validation. `--check` retains the lightweight Docker build check; a full
package additionally verifies version consistency, exact ZIP entries, CRC and
per-file SHA-256, and writes a sidecar manifest. Never ship that sidecar as plugin code.
See [delivery release runbook](docs/delivery/delivery-release-runbook.md) for the final rebuild,
all 13 migrations, controlled activation, limitations and rollback procedure.

Tracking regressions remain developer-only:
`php server/scripts/tests/plugin-tracking-retries.php` and
`php server/scripts/tests/plugin-pageview-requests.php`. Also verify classic/Blocks
checkout in isolation with the OverSeek endpoint unavailable and restored, including
cron delivery without duplicate purchases.

## Styleguides

### Code Style

- **Documentation:** Every exported function must have JSDoc/TSDoc. Comments should explain *why*, not *what*.
- **File size:** Keep files under 200 lines. If a file grows larger, propose a refactor in your PR.
- **Logging:** Use the Pino logger (`request.log` or the shared `logger` instance). No `console.log` in production code.
- **Error handling:** Use explicit error boundaries. Never swallow errors silently.
- **API routes:** Follow the Fastify route conventions documented in `.agent/skills/api-route-development/SKILL.md`.

### Commit Messages

- Use [Conventional Commits](https://www.conventionalcommits.org/).
- Present tense. "Add feature" not "Added feature".
- Imperative mood. "Move cursor to..." not "Moves cursor to...".

## Join The Project Team

If you are interested in becoming a core maintainer, please reach out via our [GitHub Issues](https://github.com/MerlinStacks/overseek/issues).
