const mongoose = require('mongoose');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `work(session)` inside a MongoDB multi-document transaction.
 *
 * - Commits only if `work` finishes without throwing; otherwise aborts (rollback).
 * - Retries the WHOLE transaction a bounded number of times when MongoDB labels
 *   the error "TransientTransactionError" (e.g. a write conflict because another
 *   request touched the same seat at the same moment).
 * - Retries just the commit when the outcome is "UnknownTransactionCommitResult".
 */
async function runInTransaction(work, { maxAttempts = 10 } = {}) {
  const session = await mongoose.startSession();
  try {
    for (let attempt = 1; ; attempt += 1) {
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      });
      try {
        const result = await work(session);
        await commitWithRetry(session);
        return result;
      } catch (err) {
        if (session.inTransaction()) {
          await session.abortTransaction().catch(() => {});
        }
        const transient = typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('TransientTransactionError');
        if (transient && attempt < maxAttempts) {
          // Exponential backoff with jitter (capped) so competing requests spread out.
          await sleep(Math.min(10 * 2 ** attempt, 400) * (0.5 + Math.random()));
          continue;
        }
        throw err;
      }
    }
  } finally {
    await session.endSession();
  }
}

async function commitWithRetry(session, maxAttempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await session.commitTransaction();
      return;
    } catch (err) {
      const unknown =
        typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('UnknownTransactionCommitResult');
      if (unknown && attempt < maxAttempts) continue;
      throw err;
    }
  }
}

module.exports = { runInTransaction };
