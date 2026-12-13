/** Parse the existing numeric JSON API without rounding or silently granting unlimited.
 * Explicit null/blank/zero preserve the legacy form contract. Values must round-trip
 * through the numeric response exactly; larger values need a separately versioned API.
 */
export function parseProfileQuota(value:unknown):bigint|null|undefined {
  if(value===null||value===undefined||value===''||value===0||value==='0')return null;
  if(typeof value==='number')return Number.isSafeInteger(value)&&value>0?BigInt(value):undefined;
  if(typeof value==='string'&&/^[0-9]{1,16}$/.test(value)){
    const n=BigInt(value);
    if(n===BigInt(0))return null;
    if(n<=BigInt(Number.MAX_SAFE_INTEGER))return n;
  }
  return undefined;
}
