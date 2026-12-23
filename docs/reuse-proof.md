# Reusing the last build

A build saves what it read and what it asked the disk. The next build takes over
everything that those answers still support. Run `npm run prove:graph` after setup
to check the [AnTT model](../verification/proofs/Reuse.antt) behind this.

## What a build saves

- For each source file, its inode, size and times. If one of them differs, a SHA-256
  digest of the content decides.
- For each directory that the resolver looked into, the names it looked for. A request
  for `./button` can end at `button.js`, `button.ios.js` or `button/`, so the
  [resolver](../src/filemap.rt) saves a digest of all names that are `button` or start
  with `button.`.

[The native check](../src/inputs.rt) compares these with the disk while JavaScript
loads the cache. One of three things follows.

1. **Nothing differs.** The last result is linked again.
2. **Files differ, answers do not.** Only the changed modules are compiled, and only
   their new requests are resolved.
3. **An answer can differ.** Every request is resolved again, and transforms are kept
   for files with the same content. A new `button.ios.js`, a removed file, a changed
   `package.json` and a link to another place lead here.

A new file that no request looked for belongs to the first case.

## The model

A build is a program that asks one question after another. The next question can depend
on every reply so far. Numbers stand for questions and replies.

- `replay` proves that the program gives the same answer on another disk if every
  question it asked before has the same reply. Nothing is assumed about other questions.
- `replay_asks` proves that it would also ask the same questions, so the saved list
  stays valid for the build after that.
- `by_digest` carries this over to digests of the replies.
- `merged` proves that one list covers several resolvers if it has the questions of each.
- `rebuild_eq_clean` proves that a build that keeps some steps and runs the others again
  has the result of a clean one, if every kept step has the same replies.
- `unasked` proves that a new name changes no reply if it belongs to no stem that was
  looked for.

The rule for one changed path is not only a model. `same_answers` in
[the production module](../src/graph_rules.rt) is proved for all inputs. It accepts a
changed file only if it is still a file, and a changed directory only if it is the same
one with the same names.

## Assumptions

- Two different replies do not have the same digest. The digests of names have 64 bits
  and are not cryptographic. They notice changes, they do not stop an attacker, who
  could also edit the cache.
- A change to a file changes its inode, size or times.
- The resolver reports every question. The model does not check that, nor the JavaScript
  caller, the operating system or the compiled ARM64 code.
- Compiling a module depends only on its content and the tracked inputs. See
  [what is not tracked](babel-cache.md#external-inputs) for Babel plugins.

[A test](../test/rebuild.test.cjs) compares cached builds with clean ones after each kind
of change, with one and with several resolvers, and counts the resolved requests.
[Another one](../test/fuzz-edits.test.cjs) does so for random edits.

For a negative control, leave `question ∷` out of `asked` in a disposable copy, or let
`rebuild` use `old` for a step that runs again. The checker rejects both.
