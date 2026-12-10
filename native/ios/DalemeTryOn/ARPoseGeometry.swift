import Foundation

enum ARPoseGeometry {
    enum Joint: Hashable {
        case leftShoulder, rightShoulder, leftElbow, rightElbow, leftWrist, rightWrist, leftHip, rightHip
    }

    struct Point {
        let x: CGFloat
        let y: CGFloat

        var cg: CGPoint { CGPoint(x: x, y: y) }
        var length: CGFloat { hypot(x, y) }
        var normal: Self { Self(x: -y, y: x) }
        var unit: Self { self * (1 / max(length, 0.001)) }
        func dot(_ other: Self) -> CGFloat { x * other.x + y * other.y }
        func between(_ other: Self, by fraction: CGFloat) -> Self { self + (other - self) * fraction }
        static func + (lhs: Self, rhs: Self) -> Self { Self(x: lhs.x + rhs.x, y: lhs.y + rhs.y) }
        static func - (lhs: Self, rhs: Self) -> Self { Self(x: lhs.x - rhs.x, y: lhs.y - rhs.y) }
        static func * (lhs: Self, rhs: CGFloat) -> Self { Self(x: lhs.x * rhs, y: lhs.y * rhs) }
    }

    struct Arm {
        let upper: [Point]
        let lower: [Point]?
        let wrist: Point?
        let crossesTorso: Bool
    }

    struct Fit {
        let torso: [Point]
        let left: Arm?
        let right: Arm?
        let shoulderWidth: CGFloat
    }

    typealias Pose = [Joint: Point]

    static func smooth(previous: Pose, current: Pose, fraction: CGFloat) -> Pose {
        current.reduce(into: [:]) { result, entry in
            result[entry.key] = previous[entry.key]?.between(entry.value, by: fraction) ?? entry.value
        }
    }

    static func fit(_ points: Pose, in image: CGRect) -> Fit? {
        guard let a = points[.leftShoulder], let b = points[.rightShoulder], image.contains(a.cg), image.contains(b.cg) else { return nil }
        let leftFirst = a.x < b.x
        let left = leftFirst ? a : b, right = leftFirst ? b : a
        let shoulderLine = right - left, width = shoulderLine.length
        guard width >= image.width * 0.085, shoulderLine.x >= width * 0.65 else { return nil }
        let lateral = shoulderLine.unit, center = left.between(right, by: 0.5)
        var down = lateral.normal
        var length = width * 1.24, hemWidth = width * 0.95
        if let hipA = points[.leftHip], let hipB = points[.rightHip] {
            let body = hipA.between(hipB, by: 0.5) - center
            let depth = body.dot(down)
            if depth > width * 0.65, depth < image.height * 0.68 {
                length = min(depth * 1.12, image.height * 0.65)
                guard width >= length * 0.33 else { return nil }
                down = down.between(body.unit, by: 0.63).unit
                hemWidth = min(max(abs((hipB - hipA).dot(lateral)) * 1.16, width * 0.77), width * 1.1)
            }
        }
        let hem = center + down * length, topLift = down * (-width * 0.055)
        let torso = [left + topLift, right + topLift, hem + lateral * (hemWidth / 2), hem - lateral * (hemWidth / 2)]
        let leftArm = arm(shoulder: left, elbow: points[leftFirst ? .leftElbow : .rightElbow],
                          wrist: points[leftFirst ? .leftWrist : .rightWrist],
                          center: center, lateral: lateral, down: down, width: width, length: length, left: true)
        let rightArm = arm(shoulder: right, elbow: points[leftFirst ? .rightElbow : .leftElbow],
                           wrist: points[leftFirst ? .rightWrist : .leftWrist],
                           center: center, lateral: lateral, down: down, width: width, length: length, left: false)
        return Fit(torso: torso, left: leftArm, right: rightArm, shoulderWidth: width)
    }

    private static func arm(shoulder: Point, elbow: Point?, wrist: Point?, center: Point, lateral: Point,
                            down: Point, width: CGFloat, length: CGFloat, left: Bool) -> Arm? {
        guard let elbow = elbow else { return nil }
        let upperVector = elbow - shoulder
        guard upperVector.length >= width * 0.14, upperVector.length < width * 1.7 else { return nil }
        let direction = upperVector.unit, normal = direction.normal
        let upper = band(shoulder - direction * (width * 0.095), normal * (width * 0.165),
                         elbow + direction * (width * 0.085), normal * (width * 0.126))
        guard let wrist = wrist else { return Arm(upper: upper, lower: nil, wrist: nil, crossesTorso: false) }
        let lowerVector = wrist - elbow
        guard lowerVector.length >= width * 0.13, lowerVector.length < width * 1.7 else {
            return Arm(upper: upper, lower: nil, wrist: nil, crossesTorso: false)
        }
        let lowerDirection = lowerVector.unit, lowerNormal = lowerDirection.normal
        let lower = band(elbow - lowerDirection * (width * 0.085), lowerNormal * (width * 0.128),
                         wrist - lowerDirection * (width * 0.038), lowerNormal * (width * 0.086))
        func inside(_ point: Point) -> Bool {
            let offset = point - center, along = offset.dot(down)
            return abs(offset.dot(lateral)) < width * 0.52 && along > -width * 0.10 && along < length
        }
        let front = (inside(wrist) || inside(elbow.between(wrist, by: 0.64))) && lowerDirection.dot(lateral) * (left ? 1 : -1) > 0.2
        return Arm(upper: upper, lower: lower, wrist: wrist, crossesTorso: front)
    }

    private static func band(_ start: Point, _ startNormal: Point, _ end: Point, _ endNormal: Point) -> [Point] {
        [start - startNormal, start + startNormal, end + endNormal, end - endNormal]
    }

    static func hull(_ points: [Point]) -> [Point] {
        let sorted = points.sorted { $0.x == $1.x ? $0.y < $1.y : $0.x < $1.x }
        guard sorted.count >= 3 else { return [] }
        func edge<S: Sequence>(_ sequence: S) -> [Point] where S.Element == Point {
            var result: [Point] = []
            for point in sequence {
                while result.count >= 2 {
                    let a = result[result.count - 2], b = result[result.count - 1]
                    if (b - a).normal.dot(point - a) > 0 { break }
                    result.removeLast()
                }
                result.append(point)
            }
            return result
        }
        return Array(edge(sorted).dropLast()) + Array(edge(sorted.reversed()).dropLast())
    }
}
