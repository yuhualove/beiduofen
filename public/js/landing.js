// Landing page interactions only. All real learning logic lives in /js/core/*.
import { toast } from './ui.js';

const header = document.getElementById('site-header');
if (header) {
  const updateHeader = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
  updateHeader();
  window.addEventListener('scroll', updateHeader, { passive: true });
}

const copyButton = document.getElementById('copy-start');
if (copyButton) {
  copyButton.addEventListener('click', async () => {
    const text = copyButton.dataset.copy || '';
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
      area.remove();
    }
    if (copied) {
      const old = copyButton.textContent;
      copyButton.textContent = '已复制 ✓';
      toast('启动命令已复制。在终端里粘贴即可。', 'success', 2400);
      setTimeout(() => {
        copyButton.textContent = old;
      }, 1900);
    } else {
      toast('复制没成功，请手动选中命令复制。', 'error');
    }
  });
}

// Only one FAQ answer open at a time keeps the page tidy.
const faqItems = Array.from(document.querySelectorAll('.faq-item'));
faqItems.forEach((item) => {
  item.addEventListener('toggle', () => {
    if (!item.open) return;
    faqItems.forEach((other) => {
      if (other !== item) other.open = false;
    });
  });
});

// A small mascot easter egg: click the seahorse to cycle through cheer lines.
const hippo = document.querySelector('.hero-hippo');
const topBubble = document.querySelector('.hero-bubble-top');
if (hippo && topBubble) {
  const lines = [
    '这一组，全对！🎉',
    '错一题？那就只练这一题。💪',
    '不是看过，是想起来。🧠',
    '多邻国像？我是海马呀。🌊',
  ];
  let index = 0;
  hippo.style.cursor = 'pointer';
  hippo.title = '戳一下小海马';
  hippo.addEventListener('click', () => {
    index = (index + 1) % lines.length;
    topBubble.textContent = lines[index];
    topBubble.classList.remove('bounce-in');
    void topBubble.offsetWidth;
    topBubble.classList.add('bounce-in');
  });
}
