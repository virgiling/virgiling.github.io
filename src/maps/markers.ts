import {
  createElement,
  MapPin,
  Plane,
  Compass,
  Award,
  BookOpen,
  GraduationCap,
  Terminal,
  type IconNode,
} from "lucide";
import { markerColor, type MapPoint } from "./types";
const icons: Record<string, IconNode> = {
  "map-pin": MapPin,
  plane: Plane,
  compass: Compass,
  award: Award,
  "book-open": BookOpen,
  "graduation-cap": GraduationCap,
  terminal: Terminal,
};
export function markerElement(points: MapPoint[], doc = document) {
  const node = doc.createElement("span");
  node.className = "map-marker-badge";
  node.style.setProperty("--marker-color", markerColor(points[0].color));
  const icon = createElement(
    Object.hasOwn(icons, points[0].icon) ? icons[points[0].icon] : MapPin,
    { "aria-hidden": "true", focusable: "false" },
  );
  node.append(icon);
  if (points.length > 1) {
    const count = doc.createElement("span");
    count.className = "map-marker-count";
    count.textContent = String(points.length);
    node.append(count);
  }
  return node;
}
function popupList(points: MapPoint[], doc: Document) {
  const list = doc.createElement("ul");
  for (const point of points) {
    const row = doc.createElement("li"),
      link = doc.createElement("a");
    link.textContent = point.title;
    link.href = point.url;
    const icon = markerElement([point], doc);
    icon.classList.add("map-popup-icon");
    row.append(icon, link);
    list.append(row);
  }
  return list;
}
export function popupElement(points: MapPoint[], doc = document) {
  const node = doc.createElement("div");
  node.className = "map-popup";
  const groups = new Map<string, MapPoint[]>();
  if (points.length >= 8) {
    for (const point of points) {
      const label = point.group || "其他";
      groups.set(label, [...(groups.get(label) || []), point]);
    }
  }
  if (groups.size >= 2) {
    const ordered = [...groups.entries()].sort(
      ([labelA, a], [labelB, b]) =>
        Number(labelA === "其他") - Number(labelB === "其他") ||
        b.length - a.length ||
        labelA.localeCompare(labelB, "zh-CN"),
    );
    ordered.forEach(([label, items], index) => {
      const section = doc.createElement("details");
      section.className = "map-popup-group";
      if (index === 0) {
        section.open = true;
        section.setAttribute("open", "");
      }
      const summary = doc.createElement("summary");
      summary.className = "map-popup-group-summary";
      const name = doc.createElement("span");
      name.className = "map-popup-group-name";
      name.textContent = label;
      const count = doc.createElement("span");
      count.className = "map-popup-group-count";
      count.textContent = String(items.length);
      summary.append(name, count);
      section.append(summary, popupList(items, doc));
      node.append(section);
    });
  } else {
    node.append(popupList(points, doc));
  }
  const location = doc.createElement("p");
  location.className = "map-popup-coordinate";
  location.textContent = points[0].coordinates.join(", ");
  node.append(location);
  return node;
}
