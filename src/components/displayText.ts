/** Shared display wording and short references. Always send original IDs to the API. */
export function readableText(text: string): string {
  return text.replace(/\bput away\b/gi, word => /^[A-Z]/.test(word) ? 'Stored' : 'stored')
    .replace(/\bput-?away\b/gi, word => /^[A-Z]/.test(word) ? 'Storing' : 'storing')
    .replace(/\b(?:(TSK|MAN|CART|ORD)-)?([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    (_, prefix: string | undefined, code: string) => `${({TSK:'Task',MAN:'Delivery',CART:'Cart',ORD:'Order'} as Record<string,string>)[prefix?.toUpperCase() ?? ''] ?? 'Ref'} ${code.toUpperCase()}`);
}
