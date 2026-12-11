/** Short references are display labels only. Always send the original ID to the API. */
export function readableText(text: string): string {
  return text.replace(/\b(?:(TSK|MAN|CART|ORD)-)?([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    (_, prefix: string | undefined, code: string) => `${({TSK:'Task',MAN:'Delivery',CART:'Cart',ORD:'Order'} as Record<string,string>)[prefix?.toUpperCase() ?? ''] ?? 'Ref'} ${code.toUpperCase()}`);
}
