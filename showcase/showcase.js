(function () {
  const copyBtn = document.getElementById('copy-clone');
  const cloneCmd = document.getElementById('clone-cmd');
  if (copyBtn && cloneCmd) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(cloneCmd.textContent.trim());
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1800);
      } catch {
        copyBtn.textContent = 'Select';
      }
    });
  }
})();
