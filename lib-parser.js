const MONEY = /\$\s*([0-9]+(?:\.[0-9]{1,2})?)/gi;
const MILES = /([0-9]+(?:\.[0-9]+)?)\s*(?:mi|miles?)\b/i;
const MINUTES = /([0-9]+)\s*(?:min|mins|minutes?)\b/i;

const NOISE = [
  /uber\s*eats/i, /delivery/i, /exclusive/i, /accept/i, /decline/i,
  /includes? expected tip/i, /estimated/i, /total/i, /miles?\b/i,
  /minutes?\b/i, /customer/i, /pickup/i, /drop.?off/i, /you(?:'|’)re/i,
  /match/i, /radar/i, /shop\s*&?\s*pay/i, /items?\b/i,
  /^\s*\$?[0-9.,]+\s*$/, /^\s*\d{1,2}:\d{2}\s*(?:am|pm)?\s*$/i
];

// Restaurant names on a stacked card. Uber lists each pickup only on cards that also print "1 dropoff" or similar.
export function stackMerchants(lines,start,count){
 const end=lines.findIndex((l,i)=>i>start&&/^\d+\s+drop.?offs?\b/i.test(l));if(start<0||end<0||count<2)return null;
 const names=[];
 for(const line of lines.slice(start+1,end)){
  const open=names.length&&(names.at(-1).split('(').length>names.at(-1).split(')').length);
  if(open||(names.length&&line.startsWith('(')))names[names.length-1]+=' '+line;
  else if(line.length>=3&&/[a-z]{2}/i.test(line)&&!/guaranteed|exclusi|incl\. tip|^accept|^decline/i.test(line))names.push(line);
 }
 return names.length>1&&names.length<=count?names:null;
}

export function parseOfferText(rawText = '') {
  const printed = String(rawText || '').replace(/\r/g, '');
  // Long offers print "1 hr 15 min". Read as minutes only, that once looked like 15. "1 hour ago" is not a duration.
  const text = printed.replace(/\b(\d{1,2})\s*(?:hrs?|hours?)\b(?!\s*ago)(?:\s*(\d{1,2})\s*(?:mins?|minutes?)\b)?/gi, (_, h, m) => (h * 60 + Number(m || 0)) + ' min');
  const lines = text.replace(/([^\n]+&[^\n]*)\n(?=(?!Accept\b|Decline\b|Match\b)[A-Za-z0-9.' -]+(?:,|$))/gm,'$1 ').split('\n').map(s => s.trim()).filter(Boolean);
  const metric=/\b\d+\s*(?:min|mins|minutes?)\b.*\b\d+(?:\.\d+)?\s*(?:mi|miles?)\b/i;
  const summary=lines.find(line=>metric.test(line)&&/\btotal\b/i.test(line))||lines.find(line=>metric.test(line));
  const card=lines.slice(0,summary?lines.indexOf(summary)+1:lines.length).join('\n').split(/(?:^|\n)[^\n]{0,5}(?:exclusive|delivery(?:\s*\(\d+\))?|add a delivery)\b/i).at(-1);
  const priceText=card.includes('$')?card:text;
  const payouts = [...priceText.matchAll(MONEY)].map(m => Number(m[1])).filter(n => Number.isFinite(n) && n > 0 && n < 500);
  const incremental = text.match(/\+\s*\$\s*(\d+(?:\.\d{1,2})?)/i);
  const uniquePayouts = [...new Set(payouts)];
  const payout = /\$\s*[0-9.]+\$/.test(priceText)?null:incremental ? Number(incremental[1]) : uniquePayouts.length === 1 ? uniquePayouts[0] : null;
  const milesMatch = (summary||text).match(MILES);
  const miles = milesMatch ? Number(milesMatch[1]) : null;
  const minuteMatches = [...text.matchAll(new RegExp(MINUTES.source, 'gi'))].map(m => Number(m[1])).filter(n => Number.isFinite(n) && n > 0 && n < 240);
  const totalDuration = (summary||text).match(/\b(\d+)\s*(?:min|mins|minutes?)\b[^\n]*\btotal\b/i);
  const uniqueMinutes = [...new Set(minuteMatches)];
  const etaMinutes = totalDuration ? Number(totalDuration[1]) : uniqueMinutes.length === 1 ? uniqueMinutes[0] : null;
  const isShop = /shop\s*&?\s*pay|shopping|\b\d+\s+items?\b/i.test(text);
  const itemMatch = text.match(/\b(\d+)\s+items?\b/i);
  const itemCount = itemMatch ? Number(itemMatch[1]) : null;
  const isAddOn = !!incremental||/add a delivery|add-on|additional delivery/i.test(text);
  const stackMatch = text.match(/\b(\d+)\s+(?:deliveries|orders|stops)\b/i) || text.match(/\bdeliver(?:y)?\s*\(\s*(\d+)\s*\)/i);
  const stackCount = stackMatch ? Math.max(1, Number(stackMatch[1])) : 1;
  const offerKind = isAddOn ? 'addon' : stackCount > 1 ? 'stack' : 'single';
  const isAddressLike = line => /\b\d{2,6}\s+[A-Za-z0-9.' -]+\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|way|ln|lane|ct|court|pl|place|pkwy|parkway|hwy|highway)\b/i.test(line)
    || /\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|way|ln|lane|ct|court|pl|place|pkwy|parkway|hwy|highway)\b.*&|&.*\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|way|ln|lane|ct|court|pl|place|pkwy|parkway|hwy|highway)\b/i.test(line)
    || /\b[A-Za-z .'-]+,\s*(?:Los Angeles|Culver City|Santa Monica|Beverly Hills|West Hollywood)\b/i.test(line);
  const plausibleMerchant = line => line.length >= 2 && line.length <= 64 && !NOISE.some(re => re.test(line)) && !isAddressLike(line) && !/^\W+$/.test(line) && /[A-Za-z]/.test(line) && !/\b5g\b|°|^\d+%?$|^[A-Z]{1,3}\d?$/.test(line);
  const summaryIndex = lines.indexOf(summary);
  let merchantIndex = -1;
  if (summaryIndex >= 0) {
    for (let i = summaryIndex + 1; i < Math.min(lines.length, summaryIndex + 10); i++) {
      if (lines[i].length>=3&&/[a-z]{2}/i.test(lines[i])&&(!/^[a-z ]{1,4}$/.test(lines[i])||/^[A-Z]/.test(lines[i]))&&plausibleMerchant(lines[i])&&!/guaranteed|exclusi|incl\. tip|drop off|^\W+$|^[a-z]{1,2}$/i.test(lines[i])) { merchantIndex = i; break; }
    }
  }
  const candidateLines = lines.filter(plausibleMerchant);
  let merchant = merchantIndex >= 0 ? lines[merchantIndex] : (summaryIndex<0?candidateLines[0]||null:null);
  if(merchant?.includes('(')&&!merchant.includes(')')&&lines[merchantIndex+1]?.endsWith(')'))merchant+=' '+lines[merchantIndex+1];
  if(merchantIndex>=0&&/street$/i.test(merchant)&&/pizzeria|restaurant|kitchen/i.test(lines[merchantIndex+1]))merchant+=' '+lines[merchantIndex+1];
  const addressLines = lines.map((line,index)=>({line,index})).filter(({line,index})=>isAddressLike(line) && (merchantIndex < 0 || index > merchantIndex));
  const lastAddress=addressLines.at(-1);
  let destinationText = lastAddress && (summaryIndex<0||lastAddress.index>summaryIndex) && !/^(?:Dr|Rd|St|Ave|Blvd),/i.test(lastAddress.line) ? lastAddress.line.replace(/\s+/g,' ').trim() : null;
  if(destinationText){
    destinationText=destinationText.replace(/& ([NSEW])(?=[A-Z][a-z])/,'& $1 ');
    if(/,\s*(?:Culver|Los|Beverly|West|Santa)$/i.test(destinationText)&&/^(?:City|Angeles|Hills|Hollywood|Monica)$/i.test(lines[lastAddress.index+1]))destinationText+=' '+lines[lastAddress.index+1];
  }
  let confidence = 0;
  if (payout != null) confidence += 0.38;
  if (miles != null) confidence += 0.28;
  if (etaMinutes != null) confidence += 0.18;
  if (merchant) confidence += 0.16;
  return { payout, miles, etaMinutes, merchant, destinationText, isShop, itemCount, isAddOn, stackCount, merchants: stackMerchants(lines, summaryIndex, stackCount), offerKind, confidence: Number(Math.min(confidence, 1).toFixed(2)), rawText: printed };
}

export function effectiveOfferRate({ payout, miles, etaMinutes, isShop, itemCount, mode = 'normal' }) {
  if (!(payout > 0)) return null;
  const rideMinutes = etaMinutes ?? ((miles || 0) / 11.5) * 60 + 5;
  const shoppingPenalty = isShop ? Math.max(8, Math.min(25, (itemCount || 6) * 1.2)) : 0;
  const repositionPenalty = mode === 'escape' ? 2 : 5;
  const effectiveMinutes = Math.max(1, rideMinutes + shoppingPenalty + repositionPenalty);
  return { effectiveMinutes: Number(effectiveMinutes.toFixed(1)), dollarsPerHour: Number((payout / effectiveMinutes * 60).toFixed(2)) };
}


export function decisionForOffer({ dollarsPerHour, target = 35, mode = 'normal' }) {
  const rate = Number(dollarsPerHour);
  const goal = Math.max(1, Number(target) || 35);
  if (!Number.isFinite(rate)) return { verdict: 'SKIP', floor: null, borderlineFloor: null, reason: 'missing_rate' };

  // $35/hr is the rolling online-income goal, not a literal per-order minimum.
  // As the market slows, rejecting an offer carries a larger expected idle-time cost.
  const takeFactor = mode === 'escape' ? 0.62 : mode === 'slow' ? 0.72 : 0.80;
  const borderlineFactor = Math.max(0.50, takeFactor - 0.10);
  const floor = goal * takeFactor;
  const borderlineFloor = goal * borderlineFactor;

  const verdict = rate >= floor ? 'TAKE' : rate >= borderlineFloor ? 'BORDERLINE' : 'SKIP';
  return {
    verdict,
    floor: Number(floor.toFixed(2)),
    borderlineFloor: Number(borderlineFloor.toFixed(2)),
    target: goal,
    mode
  };
}
