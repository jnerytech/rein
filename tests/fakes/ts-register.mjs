/**
 * For the child processes of the tests of the proxy variables (ADR 0019, section 3): the sources import `./x.js` and the file is
 * `./x.ts`, which Node runs as it is (it strips the types and nothing else). Import this first.
 */
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && specifier.endsWith('.js')) {
      try {
        return next(`${specifier.slice(0, -3)}.ts`, context);
      } catch {
        // Not a source of this project: the plain name.
      }
    }
    return next(specifier, context);
  },
});
