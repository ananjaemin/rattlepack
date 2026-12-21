# Fixed-layout incremental assembly

Run `npm run prove:graph` after setup. The Rattle theorem checker reads
[Incremental.antt](../verification/proofs/Incremental.antt) as part of the
graph rules proof. The theorem `incremental_eq_clean` concerns a functional
model of the sorted edits in [update](../bundle/incremental.cjs).

For any ordered sequence of slots and any prelude and trailer, applying
the edit plan to the previous flat byte sequence gives exactly the bytes
of a clean concatenation. A hit carries evidence that cached and clean
bytes agree. An edited slot can have any old and new contents, including
different lengths. Bytes are represented by natural numbers, so the result
also holds for arbitrary binary data.

The plan accumulates a gap across adjacent hits, starting with the prelude.
Each replacement stores the gap length, the old slot length and the new
bytes. It contains no copy of the unchanged bytes. Applying it copies the
gap from the old input, skips the old slot, appends the replacement and
continues on the unread suffix. The proof uses induction on slots. Its
invariant allows any pending prefix, which makes the hit case extend the
pending run and the edit case reset it. The final copy includes the trailer.

The corollary `allocation_exact` proves that the output length plus all
removed bytes equals the old length plus all inserted bytes. This is the
size calculation used for allocation, expressed without signed arithmetic.

## Boundary of the result

This is an AnTT proof of the model. It assumes a complete change batch,
correct module order and dependency slots, accurate old offsets, valid
cached bytes on hits and correct transformed bytes on edits. It does not
verify JavaScript execution, Buffer aliasing, filesystem event delivery,
cache invalidation, resolver behavior, or graph-changing relinks.

Run `node --test test/incremental-proof.test.cjs` to check the JavaScript
watch path against clean builds on all 15 nonempty edit masks of a four-slot
layout. For a proof negative control, omit the old-slot skip in a disposable
copy by changing `drop removed (drop gap source)` to `drop gap source`.
The proof then fails in the edit case because the old slot is still present.
