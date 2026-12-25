// Shape outlines, earcut (mapbox earcut 3.2.4, ISC — ported for exact index parity, no-holes path) and path splines.
// SPDX-License-Identifier: MIT AND ISC
#include "exact_math.h"  // first: no FMA contraction (bit-exact results)

#include <algorithm>
#include <cmath>
#include <deque>
#include <limits>

#include "internal.hpp"

namespace openbone {

// ---------------- earcut ----------------
namespace {

struct Node {
  uint32_t i;
  double x, y;
  Node* prev = nullptr;
  Node* next = nullptr;
  uint32_t z = 0;
  Node* prevZ = nullptr;
  Node* nextZ = nullptr;
};

struct Earcut {
  std::deque<Node> pool;
  std::vector<uint32_t> triangles;
  bool filteredOut = false;

  Node* createNode(uint32_t i, double x, double y) {
    pool.push_back(Node{i, x, y});
    return &pool.back();
  }
  static double area(const Node* p, const Node* q, const Node* r) {
    return (q->y - p->y) * (r->x - q->x) - (q->x - p->x) * (r->y - q->y);
  }
  static bool equals(const Node* a, const Node* b) { return a->x == b->x && a->y == b->y; }

  Node* insertNode(uint32_t i, double x, double y, Node* last) {
    Node* p = createNode(i, x, y);
    if (!last) {
      p->prev = p;
      p->next = p;
    } else {
      p->next = last->next;
      p->prev = last;
      last->next->prev = p;
      last->next = p;
    }
    return p;
  }
  static void removeNode(Node* p) {
    p->next->prev = p->prev;
    p->prev->next = p->next;
    if (p->prevZ) p->prevZ->nextZ = p->nextZ;
    if (p->nextZ) p->nextZ->prevZ = p->prevZ;
  }

  static double signedArea(const std::vector<double>& data, size_t start, size_t end) {
    double sum = 0;
    for (size_t i = start, j = end - 2; i < end; i += 2) {
      sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);
      j = i;
    }
    return sum;
  }

  Node* linkedList(const std::vector<double>& data, size_t start, size_t end, bool clockwise) {
    Node* last = nullptr;
    if (clockwise == (signedArea(data, start, end) > 0)) {
      for (size_t i = start; i < end; i += 2) last = insertNode(uint32_t(i / 2), data[i], data[i + 1], last);
    } else {
      for (long long i = (long long)end - 2; i >= (long long)start; i -= 2) last = insertNode(uint32_t(i / 2), data[i], data[i + 1], last);
    }
    if (last && equals(last, last->next)) {
      removeNode(last);
      last = last->next;
    }
    return last;
  }

  Node* filterPoints(Node* start, Node* end = nullptr) {
    if (!end) end = start;
    const bool full = end == start;
    Node* p = start;
    bool again;
    do {
      again = false;
      if (p != p->next && (equals(p, p->next) || area(p->prev, p, p->next) == 0)) {
        if (full || p == end) end = p->prev;
        filteredOut = true;
        removeNode(p);
        p = p->prev;
        again = true;
      } else if (full || p != end) {
        p = p->next;
        again = !full;
      }
    } while (again || p != end);
    return end;
  }

  static int32_t toInt32(double v) {
    // JS `| 0` (truncation toward zero, then wrap); inputs here are small.
    if (!std::isfinite(v)) return 0;
    double t = std::trunc(v);
    double m = std::fmod(t, 4294967296.0);
    if (m < 0) m += 4294967296.0;
    uint32_t u = uint32_t(m);
    return int32_t(u);
  }
  static uint32_t zOrder(double xd, double yd, double minX, double minY, double invSize) {
    int32_t x = toInt32((xd - minX) * invSize);
    int32_t y = toInt32((yd - minY) * invSize);
    x = (x | (x << 8)) & 0x00FF00FF;
    x = (x | (x << 4)) & 0x0F0F0F0F;
    x = (x | (x << 2)) & 0x33333333;
    x = (x | (x << 1)) & 0x55555555;
    y = (y | (y << 8)) & 0x00FF00FF;
    y = (y | (y << 4)) & 0x0F0F0F0F;
    y = (y | (y << 2)) & 0x33333333;
    y = (y | (y << 1)) & 0x55555555;
    return uint32_t(x | (y << 1));
  }

  static bool pointInTriangle(double ax, double ay, double bx, double by, double cx, double cy, double px, double py) {
    return (cx - px) * (ay - py) >= (ax - px) * (cy - py) && (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
           (bx - px) * (cy - py) >= (cx - px) * (by - py);
  }

  static bool isEar(Node* ear) {
    const Node *a = ear->prev, *b = ear, *c = ear->next;
    const double ax = a->x, bx = b->x, cx = c->x, ay = a->y, by = b->y, cy = c->y;
    const double x0 = std::min({ax, bx, cx}), y0 = std::min({ay, by, cy}), x1 = std::max({ax, bx, cx}), y1 = std::max({ay, by, cy});
    Node* p = c->next;
    while (p != a) {
      if (p->x >= x0 && p->x <= x1 && p->y >= y0 && p->y <= y1 && !(ax == p->x && ay == p->y) &&
          pointInTriangle(ax, ay, bx, by, cx, cy, p->x, p->y) && area(p->prev, p, p->next) >= 0)
        return false;
      p = p->next;
    }
    return true;
  }

  static bool isEarHashed(Node* ear, double minX, double minY, double invSize) {
    const Node *a = ear->prev, *b = ear, *c = ear->next;
    const double ax = a->x, bx = b->x, cx = c->x, ay = a->y, by = b->y, cy = c->y;
    const double x0 = std::min({ax, bx, cx}), y0 = std::min({ay, by, cy}), x1 = std::max({ax, bx, cx}), y1 = std::max({ay, by, cy});
    const uint32_t minZ = zOrder(x0, y0, minX, minY, invSize), maxZ = zOrder(x1, y1, minX, minY, invSize);
    Node* p = ear->prevZ;
    while (p && p->z >= minZ) {
      if (p->x >= x0 && p->x <= x1 && p->y >= y0 && p->y <= y1 && p != c && !(ax == p->x && ay == p->y) &&
          pointInTriangle(ax, ay, bx, by, cx, cy, p->x, p->y) && area(p->prev, p, p->next) >= 0)
        return false;
      p = p->prevZ;
    }
    Node* n = ear->nextZ;
    while (n && n->z <= maxZ) {
      if (n->x >= x0 && n->x <= x1 && n->y >= y0 && n->y <= y1 && n != c && !(ax == n->x && ay == n->y) &&
          pointInTriangle(ax, ay, bx, by, cx, cy, n->x, n->y) && area(n->prev, n, n->next) >= 0)
        return false;
      n = n->nextZ;
    }
    return true;
  }

  static bool onSegment(const Node* p, const Node* q, const Node* r) {
    return q->x <= std::max(p->x, r->x) && q->x >= std::min(p->x, r->x) && q->y <= std::max(p->y, r->y) && q->y >= std::min(p->y, r->y);
  }
  static bool intersects(const Node* p1, const Node* q1, const Node* p2, const Node* q2, bool includeBoundary = true) {
    const double o1 = area(p1, q1, p2), o2 = area(p1, q1, q2), o3 = area(p2, q2, p1), o4 = area(p2, q2, q1);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
    if (!includeBoundary) return false;
    if (o1 == 0 && onSegment(p1, p2, q1)) return true;
    if (o2 == 0 && onSegment(p1, q2, q1)) return true;
    if (o3 == 0 && onSegment(p2, p1, q2)) return true;
    if (o4 == 0 && onSegment(p2, q1, q2)) return true;
    return false;
  }
  static bool intersectsPolygon(const Node* a, const Node* b) {
    const double minX = std::min(a->x, b->x), maxX = std::max(a->x, b->x), minY = std::min(a->y, b->y), maxY = std::max(a->y, b->y);
    const Node* p = a;
    do {
      const Node* n = p->next;
      if ((p->x > maxX && n->x > maxX) || (p->x < minX && n->x < minX) || (p->y > maxY && n->y > maxY) || (p->y < minY && n->y < minY)) {
        p = n;
        continue;
      }
      if (p->i != a->i && n->i != a->i && p->i != b->i && n->i != b->i && intersects(p, n, a, b)) return true;
      p = n;
    } while (p != a);
    return false;
  }
  static bool locallyInside(const Node* a, const Node* b) {
    return area(a->prev, a, a->next) < 0 ? area(a, b, a->next) >= 0 && area(a, a->prev, b) >= 0
                                          : area(a, b, a->prev) < 0 || area(a, a->next, b) < 0;
  }
  static bool middleInside(const Node* a, const Node* b) {
    const Node* p = a;
    bool inside = false;
    const double px = (a->x + b->x) / 2, py = (a->y + b->y) / 2;
    do {
      const Node* n = p->next;
      if (((p->y > py) != (n->y > py)) && (px < (n->x - p->x) * (py - p->y) / (n->y - p->y) + p->x)) inside = !inside;
      p = n;
    } while (p != a);
    return inside;
  }
  static bool isValidDiagonal(const Node* a, const Node* b) {
    const bool zeroLength = equals(a, b) && area(a->prev, a, a->next) > 0 && area(b->prev, b, b->next) > 0;
    return a->next->i != b->i &&
           (zeroLength || (locallyInside(a, b) && locallyInside(b, a) && (area(a->prev, a, b->prev) != 0 || area(a, b->prev, b) != 0))) &&
           !intersectsPolygon(a, b) && (zeroLength || middleInside(a, b));
  }

  Node* splitPolygon(Node* a, Node* b) {
    Node* a2 = createNode(a->i, a->x, a->y);
    Node* b2 = createNode(b->i, b->x, b->y);
    Node* an = a->next;
    Node* bp = b->prev;
    a->next = b;
    b->prev = a;
    a2->next = an;
    an->prev = a2;
    b2->next = a2;
    a2->prev = b2;
    bp->next = b2;
    b2->prev = bp;
    return b2;
  }

  Node* cureLocalIntersections(Node* start) {
    Node* p = start;
    bool cured = false;
    do {
      Node* a = p->prev;
      Node* b = p->next->next;
      if (intersects(a, p, p->next, b, false) && locallyInside(a, b) && locallyInside(b, a)) {
        triangles.push_back(a->i);
        triangles.push_back(p->i);
        triangles.push_back(b->i);
        removeNode(p);
        removeNode(p->next);
        p = start = b;
        cured = true;
      }
      p = p->next;
    } while (p != start);
    return cured ? filterPoints(p) : p;
  }

  void splitEarcut(Node* start, double minX, double minY, double invSize) {
    Node* a = start;
    do {
      Node* b = a->next->next;
      while (b != a->prev) {
        if (a->i != b->i && isValidDiagonal(a, b)) {
          Node* c = splitPolygon(a, b);
          a = filterPoints(a, a->next);
          c = filterPoints(c, c->next);
          earcutLinked(a, minX, minY, invSize);
          earcutLinked(c, minX, minY, invSize);
          return;
        }
        b = b->next;
      }
      a = a->next;
    } while (a != start);
  }

  void indexCurve(Node* start, double minX, double minY, double invSize) {
    std::vector<Node*> arr;
    Node* p = start;
    do {
      p->z = zOrder(p->x, p->y, minX, minY, invSize);
      arr.push_back(p);
      p = p->next;
    } while (p != start);
    const size_t n = arr.size();
    if (n <= 32) {
      for (size_t i = 1; i < n; i++) {
        Node* node = arr[i];
        uint32_t z = node->z;
        long long j = (long long)i - 1;
        while (j >= 0 && arr[j]->z > z) {
          arr[j + 1] = arr[j];
          j--;
        }
        arr[j + 1] = node;
      }
    } else {
      // LSD radix sort on the z values (stable), as earcut does.
      std::stable_sort(arr.begin(), arr.end(), [](const Node* a, const Node* b) { return a->z < b->z; });
    }
    Node* prev = nullptr;
    for (Node* node : arr) {
      node->prevZ = prev;
      if (prev) prev->nextZ = node;
      prev = node;
    }
    if (prev) prev->nextZ = nullptr;
  }

  void earcutLinked(Node* ear, double minX, double minY, double invSize) {
    if (!ear) return;
    if (invSize != 0) indexCurve(ear, minX, minY, invSize);
    Node* stop = ear;
    bool cured = false;
    while (ear->prev != ear->next) {
      Node* prev = ear->prev;
      Node* next = ear->next;
      if (area(prev, ear, next) < 0 && (invSize != 0 ? isEarHashed(ear, minX, minY, invSize) : isEar(ear))) {
        triangles.push_back(prev->i);
        triangles.push_back(ear->i);
        triangles.push_back(next->i);
        removeNode(ear);
        ear = next;
        stop = next;
        continue;
      }
      ear = next;
      if (ear == stop) {
        filteredOut = false;
        ear = filterPoints(ear);
        if (filteredOut) {
          stop = ear;
          continue;
        }
        if (!cured) {
          ear = cureLocalIntersections(ear);
          stop = ear;
          cured = true;
          continue;
        }
        splitEarcut(ear, minX, minY, invSize);
        break;
      }
    }
  }
};

}  // namespace

void clipComplement(const std::vector<float>& polygon, double minX, double minY, double maxX, double maxY,
                    std::vector<float>& vertices, std::vector<uint16_t>& indices) {
  vertices.clear();
  indices.clear();
  const size_t n = polygon.size() / 2;
  // Rectangle, counter-clockwise (y up) from the bottom-right corner.
  std::vector<double> ring;
  if (n < 3) {
    ring = {maxX, minY, maxX, maxY, minX, maxY, minX, minY};
  } else {
    double area = 0;
    size_t right = 0;
    for (size_t i = 0, j = n - 1; i < n; j = i++) {
      area += (double(polygon[j * 2]) - polygon[i * 2]) * (double(polygon[i * 2 + 1]) + polygon[j * 2 + 1]);
      if (polygon[i * 2] > polygon[right * 2]) right = i;
    }
    // area > 0 means counter-clockwise (y up); the hole must run clockwise inside the counter-clockwise rectangle.
    const bool cw = area < 0;
    const double bx = maxX, by = polygon[right * 2 + 1];
    // Bridge from the right edge to the rightmost polygon point: nothing of the polygon lies right of it.
    ring = {maxX, minY, bx, by};
    for (size_t k = 0; k <= n; k++) {
      const size_t i = cw ? (right + k) % n : (right + n - k % n) % n;
      ring.push_back(polygon[i * 2]);
      ring.push_back(polygon[i * 2 + 1]);
    }
    ring.insert(ring.end(), {bx, by, maxX, maxY, minX, maxY, minX, minY});
  }
  for (double v : ring) vertices.push_back(float(v));
  for (uint32_t i : earcut(ring)) indices.push_back(uint16_t(i));
}

std::vector<uint32_t> earcut(const std::vector<double>& data) {
  Earcut e;
  const size_t outerLen = data.size() & ~size_t(1);
  if (outerLen < 2) return {};
  Node* outer = e.linkedList(data, 0, outerLen, true);
  if (!outer || outer->next == outer->prev) return {};
  double minX = 0, minY = 0, invSize = 0;
  if (data.size() > 80 * 2) {
    minX = data[0];
    minY = data[1];
    double maxX = minX, maxY = minY;
    for (size_t i = 2; i < outerLen; i += 2) {
      const double x = data[i], y = data[i + 1];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    invSize = std::max(maxX - minX, maxY - minY);
    invSize = invSize != 0 ? 32767 / invSize : 0;
  }
  e.earcutLinked(outer, minX, minY, invSize);
  return e.triangles;
}

// ---------------- Shapes ----------------

std::vector<double> shapeOutline(const Attachment& s, int segments) {
  std::vector<double> pts;
  const double hw = s.width / 2, hh = s.height / 2;
  if (s.shape == ShapeKind::Rect) {
    const double r = std::min({s.radius, hw, hh});
    if (r <= 0 || std::isnan(r)) pts = {-hw, -hh, hw, -hh, hw, hh, -hw, hh};
    else {
      const double corners[4][3] = {{hw - r, -hh + r, -90}, {hw - r, hh - r, 0}, {-hw + r, hh - r, 90}, {-hw + r, -hh + r, 180}};
      const int seg = std::max(2, (int)std::floor(segments / 4.0 + 0.5));
      for (const auto& c : corners)
        for (int i = 0; i <= seg; i++) {
          const double a = (c[2] + (90.0 * i) / seg) * DEG;
          pts.push_back(c[0] + std::cos(a) * r);
          pts.push_back(c[1] + std::sin(a) * r);
        }
    }
  } else if (s.shape == ShapeKind::Ellipse) {
    for (int i = 0; i < segments; i++) {
      const double a = ((double)i / segments) * PI * 2;
      pts.push_back(std::cos(a) * hw);
      pts.push_back(std::sin(a) * hh);
    }
  } else {
    pts = s.points;
  }
  const double cos = std::cos(s.rotation * DEG), sin = std::sin(s.rotation * DEG);
  for (size_t i = 0; i + 1 < pts.size(); i += 2) {
    const double x = pts[i], y = pts[i + 1];
    pts[i] = s.x + x * cos - y * sin;
    pts[i + 1] = s.y + x * sin + y * cos;
  }
  return pts;
}

// ---------------- Splines ----------------

namespace {
constexpr int STEPS = 32;
inline double bez(double a, double b, double c, double d, double t) {
  const double u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}
inline double bezD(double a, double b, double c, double d, double t) {
  const double u = 1 - t;
  return 3 * u * u * (b - a) + 6 * u * t * (c - b) + 3 * t * t * (d - c);
}
}  // namespace

Spline::Spline(const std::vector<float>& v, bool closed_, bool constantSpeed_) : closed(closed_), constantSpeed(constantSpeed_) {
  knots = (int)(v.size() / 6);
  segments = knots < 2 ? 0 : closed ? knots : knots - 1;
  if (knots) {
    v2 = v[2];
    v3 = v[3];
  }
  ctrl.assign(std::max(segments, 1) * 8, 0.0);
  for (int s = 0; s < segments; s++) {
    const int a = s * 6, b = ((s + 1) % knots) * 6;
    const double c[8] = {v[a + 2], v[a + 3], v[a + 4], v[a + 5], v[b], v[b + 1], v[b + 2], v[b + 3]};
    for (int k = 0; k < 8; k++) ctrl[s * 8 + k] = c[k];
  }
  table.assign(segments * STEPS + 1, 0.0);
  double total = 0;
  for (int s = 0; s < segments; s++) {
    const int o = s * 8;
    double px = ctrl[o], py = ctrl[o + 1];
    for (int i = 1; i <= STEPS; i++) {
      const double t = (double)i / STEPS;
      const double x = bez(ctrl[o], ctrl[o + 2], ctrl[o + 4], ctrl[o + 6], t);
      const double y = bez(ctrl[o + 1], ctrl[o + 3], ctrl[o + 5], ctrl[o + 7], t);
      total += jsHypot(x - px, y - py);
      table[s * STEPS + i] = total;
      px = x;
      py = y;
    }
  }
  length = total;
}

PathSample Spline::point(int s, double t) const {
  const int o = s * 8;
  const double* c = ctrl.data() + o;
  const double x = bez(c[0], c[2], c[4], c[6], t), y = bez(c[1], c[3], c[5], c[7], t);
  double dx = bezD(c[0], c[2], c[4], c[6], t), dy = bezD(c[1], c[3], c[5], c[7], t);
  if (dx * dx + dy * dy < 1e-12) {
    const double t0 = std::max(0.0, t - 1e-3), t1 = std::min(1.0, t + 1e-3);
    dx = bez(c[0], c[2], c[4], c[6], t1) - bez(c[0], c[2], c[4], c[6], t0);
    dy = bez(c[1], c[3], c[5], c[7], t1) - bez(c[1], c[3], c[5], c[7], t0);
    if (dx * dx + dy * dy < 1e-18) {
      dx = c[6] - c[0];
      dy = c[7] - c[1];
    }
  }
  return {x, y, std::atan2(dy, dx)};
}

PathSample Spline::sample(double distance) const {
  if (segments == 0) return {knots ? v2 : 0, knots ? v3 : 0, 0};
  double d = distance;
  const double total = length;
  if (closed && total > 0) d = std::fmod(std::fmod(d, total) + total, total);
  else if (d <= 0 || d >= total) {
    const PathSample end = d <= 0 ? point(0, 0) : point(segments - 1, 1);
    const double over = d <= 0 ? d : d - total;
    return {end.x + std::cos(end.angle) * over, end.y + std::sin(end.angle) * over, end.angle};
  }
  if (!constantSpeed) {
    // Segment by arc length (the first whose end is past d), then the raw bezier parameter inside it.
    int seg = 0;
    while (seg < segments - 1 && table[(seg + 1) * STEPS] <= d) seg++;
    const double start = table[seg * STEPS];
    const double span = table[(seg + 1) * STEPS] - start;
    return point(seg, span > 0 ? std::min(1.0, (d - start) / span) : 0);
  }
  size_t lo = 0, hi = table.size() - 1;
  while (hi - lo > 1) {
    const size_t mid = (lo + hi) >> 1;
    if (table[mid] <= d) lo = mid;
    else hi = mid;
  }
  const double span = table[hi] - table[lo];
  const double f = span > 0 ? (d - table[lo]) / span : 0;
  const int seg = std::min(segments - 1, (int)(lo / STEPS));
  const double t = (lo - seg * STEPS + f) / STEPS;
  return point(seg, std::min(1.0, t));
}

// ---------------- CPU clipping (engines without a stencil) ----------------

namespace {

/** A vertex being clipped: position, uv and colour (4 floats, when the item has per-vertex colours). */
struct ClipVertex {
  double x, y, u, v;
  float c[4];
};

ClipVertex lerpVertex(const ClipVertex& a, const ClipVertex& b, double t) {
  ClipVertex o;
  o.x = a.x + (b.x - a.x) * t;
  o.y = a.y + (b.y - a.y) * t;
  o.u = a.u + (b.u - a.u) * t;
  o.v = a.v + (b.v - a.v) * t;
  for (int k = 0; k < 4; k++) o.c[k] = float(a.c[k] + (b.c[k] - a.c[k]) * t);
  return o;
}

/** Sutherland-Hodgman: keep the part of `poly` left of the directed edge (x0,y0)->(x1,y1) (counter-clockwise inside). */
void clipToEdge(const std::vector<ClipVertex>& poly, double x0, double y0, double x1, double y1, std::vector<ClipVertex>& out) {
  out.clear();
  const size_t n = poly.size();
  if (!n) return;
  const double ex = x1 - x0, ey = y1 - y0;
  auto side = [&](const ClipVertex& p) { return ex * (p.y - y0) - ey * (p.x - x0); };
  for (size_t i = 0; i < n; i++) {
    const ClipVertex& a = poly[i];
    const ClipVertex& b = poly[(i + 1) % n];
    const double sa = side(a), sb = side(b);
    if (sa >= 0) out.push_back(a);
    if ((sa >= 0) != (sb >= 0)) out.push_back(lerpVertex(a, b, sa / (sa - sb)));
  }
}

}  // namespace

bool clipDrawItem(const DrawItem& item, const ClipRegion& clip, DrawItem& out) {
  out = item;
  out.clip = -1;
  out.vertices.clear();
  out.uvs.clear();
  out.colors.clear();
  out.indices.clear();
  const bool hasUv = item.uvs.size() >= item.vertices.size();
  const bool hasColors = !item.colors.empty() && item.colors.size() >= item.vertices.size() * 2;
  // The mask as triangles: its own triangulation, or for an inverse mask the complement of its polygon in a rectangle
  // around the polygon and the item.
  std::vector<float> maskVerts;
  std::vector<uint16_t> maskIdx;
  if (!clip.inverse) {
    maskVerts = clip.polygon;
    maskIdx = clip.indices;
  } else {
    double minX = std::numeric_limits<double>::infinity(), minY = minX, maxX = -minX, maxY = -minX;
    auto grow = [&](const std::vector<float>& v) {
      for (size_t i = 0; i + 1 < v.size(); i += 2) {
        minX = std::min(minX, (double)v[i]);
        maxX = std::max(maxX, (double)v[i]);
        minY = std::min(minY, (double)v[i + 1]);
        maxY = std::max(maxY, (double)v[i + 1]);
      }
    };
    grow(item.vertices);
    grow(clip.polygon);
    if (!(minX <= maxX)) return false;
    if (clip.polygon.size() < 6) {
      // No polygon: an inverse mask hides nothing.
      out = item;
      out.clip = -1;
      return !item.indices.empty();
    }
    clipComplement(clip.polygon, minX - 1, minY - 1, maxX + 1, maxY + 1, maskVerts, maskIdx);
  }
  std::vector<ClipVertex> poly, tmp;
  for (size_t t = 0; t + 2 < item.indices.size(); t += 3) {
    ClipVertex tri[3];
    for (int k = 0; k < 3; k++) {
      const size_t i = item.indices[t + k];
      ClipVertex& v = tri[k];
      v.x = item.vertices[i * 2];
      v.y = item.vertices[i * 2 + 1];
      v.u = hasUv ? item.uvs[i * 2] : 0;
      v.v = hasUv ? item.uvs[i * 2 + 1] : 0;
      for (int c = 0; c < 4; c++) v.c[c] = hasColors ? item.colors[i * 4 + c] : 0.f;
    }
    for (size_t m = 0; m + 2 < maskIdx.size(); m += 3) {
      double px[3], py[3];
      for (int k = 0; k < 3; k++) {
        px[k] = maskVerts[maskIdx[m + k] * 2];
        py[k] = maskVerts[maskIdx[m + k] * 2 + 1];
      }
      const double area = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0]);
      if (area == 0) continue;
      if (area < 0) {  // make it counter-clockwise
        std::swap(px[1], px[2]);
        std::swap(py[1], py[2]);
      }
      poly.assign(tri, tri + 3);
      for (int e = 0; e < 3 && poly.size() >= 3; e++) {
        clipToEdge(poly, px[e], py[e], px[(e + 1) % 3], py[(e + 1) % 3], tmp);
        poly.swap(tmp);
      }
      if (poly.size() < 3) continue;
      double polyArea = 0;  // drop slivers (e.g. along an inverse mask's bridge seam)
      for (size_t k = 0; k < poly.size(); k++) {
        const ClipVertex &p0 = poly[k], &p1 = poly[(k + 1) % poly.size()];
        polyArea += p0.x * p1.y - p1.x * p0.y;
      }
      if (std::fabs(polyArea) < 1e-9) continue;
      const size_t base = out.vertices.size() / 2;
      if (base + poly.size() > 65535) return !out.indices.empty();  // uint16 indices
      for (const ClipVertex& v : poly) {
        out.vertices.insert(out.vertices.end(), {(float)v.x, (float)v.y});
        if (hasUv) out.uvs.insert(out.uvs.end(), {(float)v.u, (float)v.v});
        if (hasColors) out.colors.insert(out.colors.end(), v.c, v.c + 4);
      }
      for (size_t k = 1; k + 1 < poly.size(); k++)
        out.indices.insert(out.indices.end(), {(uint16_t)base, (uint16_t)(base + k), (uint16_t)(base + k + 1)});
    }
  }
  return !out.indices.empty();
}

/** The band around a closed outline; the same triangles as strokeTriangles in packages/runtime/src/stroke.ts. */
static void strokeTriangles(const std::vector<float>& outline, double width, std::vector<float>& vertices, std::vector<uint16_t>& indices) {
  vertices.clear();
  indices.clear();
  std::vector<double> pts;
  for (size_t i = 0; i + 1 < outline.size(); i += 2) {
    const size_t k = pts.size();
    if (k && std::hypot(outline[i] - pts[k - 2], outline[i + 1] - pts[k - 1]) < 1e-6) continue;
    pts.push_back(outline[i]);
    pts.push_back(outline[i + 1]);
  }
  while (pts.size() > 2 && std::hypot(pts[0] - pts[pts.size() - 2], pts[1] - pts[pts.size() - 1]) < 1e-6) pts.resize(pts.size() - 2);
  const size_t n = pts.size() / 2;
  if (n < 2 || !(width > 0)) return;
  const double h = width / 2;
  struct Side {
    double x, y, length;
  };
  std::vector<Side> sides(n);
  for (size_t i = 0; i < n; i++) {
    const size_t j = (i + 1) % n;
    const double dx = pts[j * 2] - pts[i * 2], dy = pts[j * 2 + 1] - pts[i * 2 + 1], l = std::hypot(dx, dy);
    sides[i] = {dx / l, dy / l, l};
    // Vertices 4i..4i+3: side i's start left/right, end left/right.
    for (size_t p : {i, j})
      for (double s : {h, -h}) {
        vertices.push_back(float(pts[p * 2] - sides[i].y * s));
        vertices.push_back(float(pts[p * 2 + 1] + sides[i].x * s));
      }
    const uint16_t b = uint16_t(i * 4);
    for (int k : {0, 1, 3, 0, 3, 2}) indices.push_back(uint16_t(b + k));
  }
  for (size_t i = 0; i < n; i++) {
    const size_t before = (i + n - 1) % n;
    const Side &a = sides[before], &b = sides[i];
    const double cos = a.x * b.x + a.y * b.y, cross = a.x * b.y - a.y * b.x;
    // tan of half the turn: how far along the sides the mitre's corners lie, in half widths.
    const double t = cos > -1 + 1e-9 ? std::fabs(cross) / (1 + cos) : std::numeric_limits<double>::infinity();
    const double x = pts[i * 2], y = pts[i * 2 + 1];
    if (std::hypot(1.0, t) <= 10 && t * h <= std::min(a.length, b.length)) {
      for (int k = 0; k < 2; k++) {
        const double s = k ? -h : h, along = (cross > 0 ? -1 : 1) * t * s;
        const float mx = float(x - a.y * s + a.x * along), my = float(y + a.x * s + a.y * along);
        for (size_t at : {before * 4 + 2 + k, i * 4 + k}) {
          vertices[at * 2] = mx;
          vertices[at * 2 + 1] = my;
        }
      }
    } else {
      const size_t side = cross > 0 ? 1 : 0;  // the outer side of the turn
      indices.push_back(uint16_t(vertices.size() / 2));
      indices.push_back(uint16_t(before * 4 + 2 + side));
      indices.push_back(uint16_t(i * 4 + side));
      vertices.push_back(float(x));
      vertices.push_back(float(y));
    }
  }
}

void expandStrokes(DrawList& list) {
  for (size_t i = 0; i < list.items.size(); i++) {
    if (!list.items[i].hasStroke) continue;
    list.items[i].hasStroke = false;
    if (!(list.items[i].strokeWidth > 0) || !(list.items[i].strokeColor[3] > 0)) continue;
    DrawItem band = list.items[i];
    strokeTriangles(list.items[i].vertices, band.strokeWidth, band.vertices, band.indices);
    if (band.indices.empty()) continue;
    band.color = band.strokeColor;
    band.colors.clear();
    band.dark.reset();
    const float u = band.uvs.size() > 1 ? band.uvs[0] : 0.f, v = band.uvs.size() > 1 ? band.uvs[1] : 0.f;
    band.uvs.resize(band.vertices.size());
    for (size_t k = 0; k + 1 < band.uvs.size(); k += 2) {
      band.uvs[k] = u;
      band.uvs[k + 1] = v;
    }
    list.items.insert(list.items.begin() + std::ptrdiff_t(++i), std::move(band));
  }
}

}  // namespace openbone
