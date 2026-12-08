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

if (heroImage && heroPhotos.length > 1) {
  const photoUrl = (id) => `https://drive.google.com/thumbnail?id=${id}&sz=w1600`;
  let heroPhotoIndex = 0;

  // A imagem passa a ser um elemento real para garantir a troca entre fotos.
  heroImage.style.backgroundImage = "none";
  const heroPhoto = document.createElement("img");
  heroPhoto.alt = "";
  heroPhoto.setAttribute("aria-hidden", "true");
  Object.assign(heroPhoto.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    objectFit: "cover",
    objectPosition: "center 42%",
    filter: "brightness(.72)",
    opacity: "1",
    transition: "opacity 850ms ease",
    zIndex: "0"
  });
  heroPhoto.src = photoUrl(heroPhotos[0]);

  const heroGradient = document.createElement("div");
  Object.assign(heroGradient.style, {
    position: "absolute",
    inset: "0",
    background: "linear-gradient(90deg,rgba(13,13,12,.78) 0%,rgba(13,13,12,.46) 47%,rgba(13,13,12,.08) 100%)",
    pointerEvents: "none",
    zIndex: "1"
  });

  heroImage.append(heroPhoto, heroGradient);

  window.setInterval(() => {
    const nextIndex = (heroPhotoIndex + 1) % heroPhotos.length;
    const nextPhoto = new Image();
    nextPhoto.onload = () => {
      heroPhoto.style.opacity = "0";
      window.setTimeout(() => {
        heroPhoto.src = nextPhoto.src;
        heroPhotoIndex = nextIndex;
        window.requestAnimationFrame(() => {
          heroPhoto.style.opacity = "1";
        });
      }, 850);
    };
    nextPhoto.src = photoUrl(heroPhotos[nextIndex]);
  }, 5000);
}
