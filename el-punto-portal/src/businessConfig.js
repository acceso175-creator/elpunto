export const BUSINESS_WHATSAPP = '5216146087217';
export const BUSINESS_PHONE_DISPLAY = '614 608 7217';
export const BUSINESS_WHATSAPP_URL = `https://wa.me/${BUSINESS_WHATSAPP}`;

export const BUSINESS_PHONE_TEL = 'tel:+5216146087217';

export function orderWhatsAppLink(message, browser) {
  const isMobile = browser.userAgentData?.mobile
    || /Android|iPhone|iPad|iPod|Mobile/i.test(browser.userAgent)
    || (browser.platform === 'MacIntel' && browser.maxTouchPoints > 1);
  const text = encodeURIComponent(message);

  return isMobile
    ? { href: `${BUSINESS_WHATSAPP_URL}?text=${text}` }
    : { href: `https://web.whatsapp.com/send?phone=${BUSINESS_WHATSAPP}&text=${text}`, target: '_blank' };
}
