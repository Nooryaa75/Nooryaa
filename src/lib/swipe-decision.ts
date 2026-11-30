type WriteResult = { error: { message: string } | null };

/** Never persist a pass until the requested like has been accepted. */
export async function saveSwipeDecision(
  saveLike: () => PromiseLike<WriteResult>,
  savePass: () => PromiseLike<WriteResult>,
) {
  const { error: likeError } = await saveLike();
  if (likeError && !likeError.message.includes("duplicate")) {
    return { likeError, swipeError: null };
  }
  const { error: swipeError } = await savePass();
  return { likeError, swipeError };
}