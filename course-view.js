// All horizontal coordinates are local meters, east and north of the project origin.
export function groundHeight(grid, [x, y]) {
  const gx = Math.max(0, Math.min(grid.cols - 1, (x - grid.x0) / grid.step));
  const gy = Math.max(0, Math.min(grid.rows - 1, (y - grid.y0) / grid.step));
  const col = Math.min(grid.cols - 2, Math.floor(gx));
  const row = Math.min(grid.rows - 2, Math.floor(gy));
  const fx = gx - col,
    fy = gy - row,
    i = row * grid.cols + col;
  const south = grid.z[i] * (1 - fx) + grid.z[i + 1] * fx;
  const north = grid.z[i + grid.cols] * (1 - fx) + grid.z[i + grid.cols + 1] * fx;
  return south * (1 - fy) + north * fy;
}

export function measureCourse(geo, course) {
  const points = course.points;
  const distance = [0];
  for (let i = 1; i < points.length; i++) {
    distance.push(
      distance[i - 1] +
        Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]),
    );
  }
  const total = distance.at(-1);
  const heights = points.map((point) => groundHeight(geo.grid, point));
  function position(progress) {
    const target = Math.min(1, Math.max(0, progress)) * total;
    let i = 1;
    while (i < distance.length - 1 && distance[i] < target) i++;
    const t = (target - distance[i - 1]) / (distance[i] - distance[i - 1] || 1);
    return {
      x: points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
      y: points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
      z: heights[i - 1] + (heights[i] - heights[i - 1]) * t,
    };
  }
  return {
    points,
    distance,
    total,
    heights,
    position,
    low: Math.min(...heights),
    high: Math.max(...heights),
  };
}

function prepareCanvas(canvas) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  const pixelsWide = Math.max(1, Math.round(width * density));
  const pixelsHigh = Math.max(1, Math.round(height * density));
  if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
  if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(density, 0, 0, density, 0, 0);
  return { ctx, width, height };
}

export function drawProfile(canvas, route, progress) {
  const { ctx, width, height } = prepareCanvas(canvas);
  ctx.clearRect(0, 0, width, height);
  const left = 6,
    right = width - 6,
    bottom = height - 5;
  const x = (fraction) => left + fraction * (right - left);
  const y = (z) => bottom - 3 - ((z - route.low) / (route.high - route.low || 1)) * (height - 16);
  ctx.beginPath();
  for (let i = 0; i < route.points.length; i++) {
    const px = x(route.distance[i] / route.total),
      py = y(route.heights[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = "#163443";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.lineTo(right, bottom);
  ctx.lineTo(left, bottom);
  ctx.closePath();
  const wash = ctx.createLinearGradient(0, 0, 0, height);
  wash.addColorStop(0, "rgba(65,147,163,.44)");
  wash.addColorStop(1, "rgba(65,147,163,.04)");
  ctx.fillStyle = wash;
  ctx.fill();
  const px = x(progress),
    py = y(route.position(progress).z);
  ctx.beginPath();
  ctx.moveTo(px, 5);
  ctx.lineTo(px, bottom);
  ctx.strokeStyle = "#6c8891";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px, py, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = "#bd4329";
  ctx.fill();
}

export function createPlanMap(canvas, geo, route) {
  let background, transform;
  function refresh() {
    const { width, height } = prepareCanvas(canvas);
    if (width < 2 || height < 2) return;
    background = document.createElement("canvas");
    background.width = canvas.width;
    background.height = canvas.height;
    const ctx = background.getContext("2d");
    ctx.scale(background.width / width, background.height / height);
    const [west, south, east, north] = geo.bounds;
    const scale = Math.min((width - 30) / (east - west), (height - 54) / (north - south));
    const left = (width - (east - west) * scale) / 2,
      top = (height - 18 - (north - south) * scale) / 2;
    transform = ([x, y]) => [left + (x - west) * scale, top + (north - y) * scale];
    function path(points, color, weight, fill) {
      if (!points?.length) return;
      ctx.beginPath();
      points.forEach((point, i) =>
        i ? ctx.lineTo(...transform(point)) : ctx.moveTo(...transform(point)),
      );
      if (fill) {
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (color) {
        ctx.lineWidth = weight;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    }
    const grid = geo.grid,
      low = Math.min(...grid.z),
      high = Math.max(...grid.z);
    for (let r = 0; r < grid.rows - 1; r++)
      for (let c = 0; c < grid.cols - 1; c++) {
        const i = r * grid.cols + c,
          z = grid.z[i],
          t = (z - low) / (high - low || 1);
        const shade = Math.max(0, Math.min(1, t * 0.65 + 0.25 + (grid.z[i + 1] - z) * 0.035));
        ctx.fillStyle =
          "rgb(" +
          [154 + 48 * shade, 187 + 35 * shade, 186 + 34 * shade].map(Math.round).join(",") +
          ")";
        const [px, py] = transform([grid.x0 + c * grid.step, grid.y0 + (r + 1) * grid.step]);
        ctx.fillRect(px, py, grid.step * scale + 0.6, grid.step * scale + 0.6);
      }
    if (geo.park?.length) path(geo.park, "#547b87", 1);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const road of geo.roads || [])
      path(road.line, "#fff1d3", Math.max(1.5, road.width * scale * 0.72));
    for (const building of geo.buildings || []) path(building.ring, "#8c9d9b", 0.7, "#d6cfbd");
    for (const trail of geo.paths || []) path(trail, "#76949b", 1);
    path(route.points, "#163443", 4.5);
    const [sx, sy] = transform(route.points[0]);
    ctx.fillStyle = "#b13e29";
    ctx.fillRect(sx - 2, sy - 12, 2, 13);
    ctx.fillRect(sx, sy - 12, 8, 5);
    ctx.font = "bold 11px ui-monospace, monospace";
    ctx.fillStyle = "#173b4c";
    ctx.textAlign = "right";
    ctx.fillText("N", width - 6, 19);
    ctx.beginPath();
    ctx.moveTo(width - 10, 23);
    ctx.lineTo(width - 13, 32);
    ctx.lineTo(width - 7, 32);
    ctx.closePath();
    ctx.fill();
  }
  function draw(progress, lap = route) {
    if (!background || background.width !== canvas.width) refresh();
    if (!background) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(background, 0, 0, w, h);
    const pos = lap.position(progress);
    const [x, y] = transform([pos.x, pos.y]);
    if (progress > 0) {
      const target = progress * lap.total;
      ctx.beginPath();
      ctx.moveTo(...transform(lap.points[0]));
      for (let i = 1; i < lap.points.length && lap.distance[i] < target; i++) {
        ctx.lineTo(...transform(lap.points[i]));
      }
      ctx.lineTo(x, y);
      ctx.lineWidth = 2.25;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = "#fff2d6";
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, 4.4, 0, Math.PI * 2);
    ctx.strokeStyle = "#173544";
    ctx.lineWidth = 2.3;
    ctx.fillStyle = "#ffda43";
    ctx.fill();
    ctx.stroke();
  }
  return { refresh, draw };
}
