const torch = document.querySelector('.torch-spotlight');

if (torch && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const hideTorch = () => torch.classList.remove('torch-active');

  document.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' || event.target.closest?.('.composer')) {
      hideTorch();
      return;
    }

    torch.style.left = `${event.clientX}px`;
    torch.style.top = `${event.clientY}px`;
    torch.classList.add('torch-active');
  });

  document.documentElement.addEventListener('pointerleave', hideTorch);
  window.addEventListener('blur', hideTorch);
}
