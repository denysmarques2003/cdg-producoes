const menuButton = document.querySelector(".menu-toggle");
const nav = document.querySelector(".main-nav");

menuButton?.addEventListener("click", () => {
  const isOpen = nav.classList.toggle("open");
  menuButton.setAttribute("aria-expanded", String(isOpen));
});

nav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    nav.classList.remove("open");
    menuButton?.setAttribute("aria-expanded", "false");
  });
});

document.querySelector("#year").textContent = new Date().getFullYear();

document.querySelectorAll(".photo img").forEach((img) => {
  img.addEventListener("error", () => {
    img.closest(".photo")?.classList.add("image-unavailable");
    img.alt = "Imagem temporariamente indisponível";
  });
});

// Alternância automática das fotos na imagem principal da abertura
const heroImage = document.querySelector(".hero-image");
const heroPhotos = [
  "1p60U6Rl2NyH1Su_bzsuvbf8VuJm0ce4U",
  "1_VVcDQUQPPltvIcbisv4MFuJNJFDZ9i_",
  "1BQREHx0LGcGosRgX0aLSiGY5Dagm0h6Q",
  "1CzcLOSUKB2fRg1NK6hgid5iVxzbf9JwE",
  "17nORnCZkwrl_VqcIWppm7ckmedwOjboN",
  "1aylwujQKUG7R4OQmeqKp8XaugUWLNktl",
  "1sH4LmbRO5fxnaTZSs9IZT8lyK1mEaI2p",
  "1sLCNJVHNIMkyrUjDx2kuWwsie38r9iKT",
  "1mfZkwELu9yYjZZSLo8nNgFmcx5oQF3DS",
  "1rUah5CDsFX3rO3-p4M1L1EPFht3fb3fR"
];

if (heroImage && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let heroPhotoIndex = 0;
  heroImage.style.transition = "opacity 700ms ease";

  window.setInterval(() => {
    heroPhotoIndex = (heroPhotoIndex + 1) % heroPhotos.length;
    heroImage.style.opacity = "0";

    window.setTimeout(() => {
      const photoUrl = `https://drive.google.com/thumbnail?id=${heroPhotos[heroPhotoIndex]}&sz=w1600`;
      heroImage.style.backgroundImage = `linear-gradient(90deg,rgba(13,13,12,.86) 0%,rgba(13,13,12,.58) 47%,rgba(13,13,12,.08) 100%),url("${photoUrl}")`;
      heroImage.style.opacity = "1";
    }, 700);
  }, 5000);
}

