// The outbound and homebound stem share samples up to the summit junction.
export function stemEnd(points) {
  const last = points.length - 1;
  let end = 0;
  while (end + 1 < last - end - 1) {
    const a = points[end + 1], b = points[last - end - 1];
    if (a[0] !== b[0] || a[1] !== b[1]) break;
    end++;
  }
  return end;
}

function addShape(svg, tag, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  svg.append(element);
  return element;
}

export function createRoadbook(root, junction, seek) {
  const buttons = [...root.querySelectorAll("button")];
  const targets = [], markers = [];
  let breaks, current, project;
  buttons.forEach((button, i) => button.addEventListener("click", () => seek(targets[i])));

  function setRoute(route, reversed = false) {
    const {points, distance, total, high, heights} = route;
    const last = points.length - 1;
    const ends = [0, junction, last - junction, last];
    breaks = ends.map(i => distance[i] / total);
    const xs = points.map(p => p[0]), ys = points.map(p => -p[1]);
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
    const scale = Math.min(138 / width, 106 / height);
    const x = n => 78 + (n - left - width / 2) * scale;
    const y = n => 62 + (-n - top - height / 2) * scale;
    const coordinates = points.map(([east, north]) => x(east) + "," + y(north));
    const line = {fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round"};
    const mi = meters => (meters / 1609.344).toFixed(2);

    buttons.forEach((button, i) => {
      const start = ends[i], end = ends[i + 1];
      targets[i] = i === 1 ? distance[heights.indexOf(high)] / total : (breaks[i] + breaks[i + 1]) / 2;
      button.querySelector("small").textContent = mi(distance[start]) + "–" + mi(distance[end]) + " mi";
      const svg = button.querySelector("svg");
      svg.replaceChildren();
      svg.setAttribute("viewBox", "0 0 156 124");
      addShape(svg, "polyline", {...line, points: coordinates.join(" "), stroke: "#b9afa0", "stroke-width": 2});
      addShape(svg, "polyline", {...line, points: coordinates.slice(start, end + 1).join(" "), stroke: "currentColor", "stroke-width": 3.4});
      // Keep the summit arrow on the same stretch of trail as it changes direction.
      const arrowAt = i === 1 ? (reversed ? 0.79 : 0.21) : 0.62;
      const fraction = breaks[i] + (breaks[i + 1] - breaks[i]) * arrowAt;
      const p = route.position(fraction), next = route.position(fraction + 0.008);
      const angle = Math.atan2(p.y - next.y, next.x - p.x) * 180 / Math.PI;
      addShape(svg, "path", {...line, d: "M-5 -5 L3 0 L-5 5", stroke: "currentColor", "stroke-width": 3,
        transform: "translate(" + x(p.x) + " " + y(p.y) + ") rotate(" + angle + ")"});
      addShape(svg, "circle", {cx: x(points[start][0]), cy: y(points[start][1]), r: 3.7,
        fill: "var(--cream)", stroke: "currentColor", "stroke-width": 2});
      markers[i] = addShape(svg, "circle", {r: 4.8, fill: "#ffda43", stroke: "currentColor", "stroke-width": 2, visibility: "hidden"});
    });
    current = -1;
    project = point => [x(point.x), y(point.y)];
  }

  function draw(progress, point) {
    const leg = progress < breaks[1] ? 0 : progress < breaks[2] ? 1 : 2;
    if (leg !== current) {
      buttons.forEach((button, i) => {
        if (i === leg) button.setAttribute("aria-current", "step");
        else button.removeAttribute("aria-current");
        markers[i].setAttribute("visibility", i === leg ? "visible" : "hidden");
      });
      current = leg;
    }
    const [x, y] = project(point);
    markers[leg].setAttribute("cx", x);
    markers[leg].setAttribute("cy", y);
  }
  return {setRoute, draw};
}
