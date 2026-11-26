# javara-events-api

## Development

```bash
npm install
cp .env.example .env
npx prisma generate    # required before typecheck/build
npm run dev
```

### Code quality

| Script                 | Purpose                                                       |
| ---------------------- | ------------------------------------------------------------- |
| `npm run format`       | Format all files with Prettier                                |
| `npm run format:check` | Check formatting without writing (for CI)                     |
| `npm run typecheck`    | `tsc --noEmit` over `src/`, `prisma/*.ts`, `prisma.config.ts` |
| `npm run check`        | `format:check` + `typecheck`                                  |

The pre-commit hook (husky + lint-staged) runs Prettier on staged files, then
runs `typecheck`. A commit with a type error is rejected.

ESLint is not set up yet: typescript-eslint does not support TypeScript 7.
Add it once support lands.
