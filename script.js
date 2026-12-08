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

// Slideshow da foto principal: duas camadas permitem uma transição real.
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
  const makeLayer = (opacity) => {
    const img = document.createElement("img");
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    Object.assign(img.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      objectFit: "cover",
      objectPosition: "center 42%",
      filter: "brightness(.72)",
      opacity: String(opacity),
      transition: "opacity 900ms ease",
      zIndex: "0"
    });
    return img;
  };

  heroImage.style.backgroundImage = "none";
  const layers = [makeLayer(1), makeLayer(0)];
  let activeLayer = 0;
  let photoIndex = 0;
  layers[0].src = photoUrl(heroPhotos[0]);

  const gradient = document.createElement("div");
  Object.assign(gradient.style, {
    position: "absolute",
    inset: "0",
    background: "linear-gradient(90deg,rgba(13,13,12,.78) 0%,rgba(13,13,12,.46) 47%,rgba(13,13,12,.08) 100%)",
    pointerEvents: "none",
    zIndex: "2"
  });
  heroImage.append(layers[0], layers[1], gradient);

  const showNextPhoto = (attempt = 0) => {
    if (attempt >= heroPhotos.length - 1) return;
    const nextIndex = (photoIndex + 1) % heroPhotos.length;
    const nextLayer = 1 - activeLayer;
    const candidate = new Image();

    candidate.onload = () => {
      layers[nextLayer].src = candidate.src;
      layers[nextLayer].style.opacity = "1";
      layers[activeLayer].style.opacity = "0";
      activeLayer = nextLayer;
      photoIndex = nextIndex;
    };

    candidate.onerror = () => {
      // Se uma foto do Drive falhar, tenta a próxima em vez de travar o slideshow.
      photoIndex = nextIndex;
      showNextPhoto(attempt + 1);
    };

    candidate.src = photoUrl(heroPhotos[nextIndex]);
  };

  window.setInterval(() => {
    showNextPhoto();
  }, 5000);
}
