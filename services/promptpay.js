/**
 * Pure EMVCo PromptPay QR Payload Generator (0% fee Thai bank QR)
 * Supports 10-digit mobile numbers (08x/09x/06x), 13-digit National ID / Tax ID, and e-Wallet IDs.
 */

function crc16Ccitt(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag, value) {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

function formatPromptPayTarget(rawId) {
  const digits = String(rawId || '').replace(/[^0-9]/g, '');
  if (!digits) return null;

  // Mobile number: 10 digits starting with 0 -> 0066 + 9 digits
  if (digits.length === 10 && digits.startsWith('0')) {
    return { tag: '01', value: '0066' + digits.slice(1) };
  }
  // Already 66XXXXXXXXX
  if (digits.length === 11 && digits.startsWith('66')) {
    return { tag: '01', value: '00' + digits };
  }
  // 13-digit National ID / Tax ID
  if (digits.length === 13) {
    return { tag: '02', value: digits };
  }
  // 15-digit e-Wallet ID
  if (digits.length === 15) {
    return { tag: '03', value: digits };
  }
  return null;
}

function generatePromptPayPayload(promptPayId, amountBaht) {
  const target = formatPromptPayTarget(promptPayId);
  if (!target) return null;

  const merchantInfo = tlv('00', 'A000000677010111') + tlv(target.tag, target.value);
  const amt = Number(amountBaht);
  const hasAmount = Number.isFinite(amt) && amt > 0;

  let payload =
    tlv('00', '01') +
    tlv('01', hasAmount ? '12' : '11') +
    tlv('29', merchantInfo) +
    tlv('58', 'TH') +
    tlv('53', '764');

  if (hasAmount) {
    payload += tlv('54', amt.toFixed(2));
  }

  payload += '6304';
  return payload + crc16Ccitt(payload);
}

module.exports = {
  generatePromptPayPayload,
  formatPromptPayTarget,
};
