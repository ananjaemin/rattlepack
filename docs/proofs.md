# What is proved, and what is not

Three different claims appear in this repository.

- **Proved** means that Rattle's checker accepts a proof for every possible input.
- **Tested** means that a test runs the real program on chosen or random inputs.
- **Assumed** means that a proof relies on it and nothing checks it there.

The program that you run is built with `--unproved`. Rattle can carry proofs down to
machine code only on x86-64 Linux, not on Apple Silicon. So every proof below is about
source code or about a model, never about the ARM64 binary.

## Proved for the code that runs

These functions are compiled into the native binary, and their contracts hold for all
inputs. The sources are [graph_rules.rt](../src/graph_rules.rt) and
[linker.rt](../src/linker.rt).

| Function | What is proved | Used for |
|---|---|---|
| `linked` | If it accepts a bundle, no module ID occurs twice and every reference has its module | Each full link |
| `cyclic` | A component is a cycle exactly if it has several modules or imports itself | Cycle report |
| `extend` | The smallest range of IDs that has the new one, without overflow | Reading the graph |
| `claim` | A module is visited once | Graph order, invalidation |
| `advance` | An offset is exact, or refused if it leaves the limit | Graph cursors, patches of the bundle |
| `try_suffixes` | The search goes on exactly if the exact name is missing | File lookup |
| `same_answers` | A changed path is accepted only if every question about it has the same answer | [Reusing the last build](reuse-proof.md) |

Their callers are not proved. They are ordinary Rattle or JavaScript code with tests.

## Proved for a model

A model is a small description of the algorithm. If the code differs from it, the proof
says nothing about the code.

| Model | What is proved |
|---|---|
| [Reach](reach-proof.md) | A finished traversal marks exactly the reachable modules, and invalidation exactly the live modules that depend on a change |
| [Incremental](incremental-proof.md) | A patched bundle has the bytes of a newly joined one |
| [Resolution](optimization-proof.md) | Looking up the exact name first, and using a directory index, finds the same file as searching in order |
| [Stream](stream-proof.md) | Shared resolutions, batches and numbered slots give the result of separate calls |
| [Reuse](reuse-proof.md) | A build repeats its result if every question it asked has the same reply |

## Assumed

**About the machine**

- The compiler, its library, the ARM64 code generator and the linker are right.
- The contracts of Rattle's core library hold. Its source has proofs for them, which
  `PROVE_LIBRARY=1` checks too.
- macOS, the file system and Node.js do what they document.
- A change to a file changes its inode, size or times.
- Files stay as they are while one build reads them.

**About our own code**

- The JavaScript passes the right input to the native code and uses the answer as intended.
  For the linker, this means that it sends the ID of every module and every reference.
- The native parsers read numbers and paths correctly.
- The queues and stacks of the graph code follow the traversal in the model.
- The resolver reports every question that it asked.
- Modules, slots and old offsets have the order that the patch model expects.
- Two different lists of names don't share a 64-bit digest.

**About other people's code**

- SWC, Babel, Hermes and the plugins of a project translate a module correctly, and give
  the same output for the same input.
- A Babel plugin reads nothing beyond [the tracked inputs](babel-cache.md#external-inputs).

## Not proved at all

- Which file an import should lead to: manifests, `exports` and platform suffixes. This is
  tested against Metro's resolver, also with random packages.
- The transforms, the runtime of a bundle and Fast Refresh. These are tested against Metro
  on Hermes, and on a simulator and an emulator.
- Source maps, assets and Expo's virtual modules.
- [Which Babel plugins can be left out](babel-cache.md#which-plugins-run) of a file.
- That builds end, or how long they take.

## Check it yourself

```sh
npm run setup
npm run prove:graph
```

`npm run prove:wrong` then breaks each proved file on purpose, one line at a time, and
fails if the checker still accepts it. A contract that is too weak would show up there.
CI runs both when a proof, a proved function or the scripts change.
