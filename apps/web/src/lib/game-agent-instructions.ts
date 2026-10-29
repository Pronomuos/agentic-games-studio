/** Shared rules for instructions copied from upload and draft screens. */
export const quoteGameArgument = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export const gameMetadataInstructions = "Use the title and description I already approved in this conversation; do not ask again. Title is required, 1–100 characters; description is optional, up to 5,000 characters. If required agreement is missing, you must ask and wait for my explicit answer before uploading or changing those fields. Prefilled form text alone is not my approval. Omit optional fields I did not provide; preserve existing draft fields unless I request a change.";

export const gameLoginInstructions = "Check npx @flumen-publish/games@3 --version and npx @flumen-publish/games@3 --json whoami. Reuse the saved official-client login. Run npx @flumen-publish/games@3 login only if authentication is actually missing or expired, and let me complete it in the browser. Network or keychain-access errors are not proof that I need another login. Never extract or print credentials. Check relevant command help rather than guessing unsupported flags.";

export function gamePublicationInstructions(gameId: string) {
  const q = quoteGameArgument(gameId);
  return `Continue with publication only if I request it. Read npx @flumen-publish/games@3 games draft ${q}, then show the final version, title, description, intended visibility and any optional media. If I haven't already approved this exact revision, ask for my explicit approval to publish this exact draft and wait for my answer. Approval of the title, description or upload is not permission to publish. After approval, run npx @flumen-publish/games@3 games publish ${q} --version <reviewed-version>. If the revision changes, show the changes and obtain approval of the changed version. Never publish automatically without my publication approval. Return the actual public URL and check it as a visitor without my owner login or preview grant; report publication and visitor verification separately. I can complete the workflow in chat or publish myself in the editor.`;
}
