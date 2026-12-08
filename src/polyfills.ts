// pdf.js 4 uses Promise.withResolvers (Chrome 119+). Anna's desktop shell / older
// browsers may predate it, so provide it before pdf.js is evaluated.
type WR = <T>() => { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const P = Promise as unknown as { withResolvers?: WR };
if (typeof P.withResolvers !== 'function') {
  P.withResolvers = function <T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => {
      resolve = a;
      reject = b;
    });
    return { promise, resolve, reject };
  } as WR;
}
export {};
