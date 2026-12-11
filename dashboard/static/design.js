const ramps = { grey: [50,100,200,300,400,500,600,700,800,900], blue: [50,100,200,400,500,600,700], green: [50,700], yellow: [50,700], red: [50,500,700] };
  const css = getComputedStyle(document.documentElement);
  document.getElementById("sw").innerHTML = Object.entries(ramps).flatMap(([n, steps]) => steps.map((s) => {
    const v = css.getPropertyValue(`--${n}-${s}`).trim();
    return `<div><i style="background:${v}"></i><span>${n}-${s}<br>${v}</span></div>`;
  })).join("");
