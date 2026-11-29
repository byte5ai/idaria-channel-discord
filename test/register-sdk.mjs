// Test-only: resolves the host-provided peers (`@idaria/channel-sdk`,
// `@idaria/plugin-api`) to a built idaria checkout, the same way the
// typecheck `paths` do. Point IDARIA_REPO at the checkout root (default: the
// sibling `../` the tsconfig assumes) and build its channel SDK first.
import { register } from 'node:module';

register('./sdk-resolve-hooks.mjs', import.meta.url);
