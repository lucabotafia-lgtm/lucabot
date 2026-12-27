// Script inline que aplica los ajustes locales de apariencia antes de pintar (va en app/layout.tsx junto al del tema).
// Sin importaciones a propósito: lo lee el layout (servidor) y no debe arrastrar módulos de cliente.
export const AJUSTES_BOOT = `(function(){try{var o=localStorage.getItem("lb_ocultar");if(o)document.documentElement.setAttribute("data-ocultar",o);var l=localStorage.getItem("lb_letra");if(l)document.documentElement.setAttribute("data-letra",l);}catch(e){}})();`;
