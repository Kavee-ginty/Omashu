import { expect, it } from 'vitest';
import { readableText } from '../src/components/displayText';
it('formats embedded references consistently without altering custom short references',()=>{
 expect(readableText('TSK-1a4c150f-2697-4bfa-b210-7709d4eab6a5')).toBe('Task 1A4C150F');
 expect(readableText('MAN-2b5659a7-f792-4bd3-be2c-ce1a82b6f354')).toBe('Delivery 2B5659A7');
 expect(readableText('Assigned TSK-1a4c150f-2697-4bfa-b210-7709d4eab6a5.')).toBe('Assigned Task 1A4C150F.');
 expect(readableText('TSK-TEST · ORD-102 · A1-B01')).toBe('TSK-TEST · ORD-102 · A1-B01');
});
