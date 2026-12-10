import UIKit

final class ARJacketPreview: UIView {
    struct Frame {
        let image: UIImage
        let fit: ARPoseGeometry.Fit?
        let hands: [[ARPoseGeometry.Point]]
    }

    private static let fabricSize = CGSize(width: 420, height: 546)
    private static let bodyOutline = points([180, 51, 240, 51, 259, 76, 299, 92, 322, 117,
        309, 199, 313, 459, 108, 459, 110, 195, 98, 119, 117, 98, 157, 78])
    private static let upperLeft = points([128, 113, 88, 111, 78, 300, 117, 300])
    private static let upperRight = points([332, 111, 292, 113, 304, 300, 344, 300])
    private static let lowerLeft = points([117, 289, 78, 289, 68, 464, 112, 464])
    private static let lowerRight = points([344, 289, 304, 289, 309, 464, 357, 464])
    private static let sourceGrid = (0...2).flatMap { row in
        (0...2).map { column in ARPoseGeometry.Point(x: CGFloat(column * 210), y: CGFloat(row * 273)) }
    }

    private let jacket = UIImage(named: "Jacket486816")
    private lazy var bodyTexture: UIImage? = {
        guard let jacket = jacket else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: ARJacketPreview.fabricSize, format: format).image { context in
            ARJacketPreview.clip(ARJacketPreview.bodyOutline, in: context.cgContext)
            jacket.draw(in: CGRect(origin: .zero, size: ARJacketPreview.fabricSize))
        }
    }()
    private var frameData: Frame?
    private var showJacket = true

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = true
        contentMode = .redraw
        isAccessibilityElement = true
        accessibilityLabel = "相机试穿预览"
    }

    required init?(coder: NSCoder) { fatalError("Use init(frame:)") }

    func setFrame(_ frame: Frame?) {
        frameData = frame
        setNeedsDisplay()
    }

    func setJacketVisible(_ value: Bool) {
        guard showJacket != value else { return }
        showJacket = value
        setNeedsDisplay()
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        context.setFillColor(UIColor(red: 0.13, green: 0.105, blue: 0.115, alpha: 1).cgColor)
        context.fill(bounds)
        guard let frame = frameData else { return }
        let size = frame.image.size
        let scale = min(bounds.width / size.width, bounds.height / size.height)
        guard scale > 0 else { return }
        let cameraRect = CGRect(origin: .zero, size: size)
        context.saveGState()
        context.translateBy(x: (bounds.width - size.width * scale) / 2, y: (bounds.height - size.height * scale) / 2)
        context.scaleBy(x: scale, y: scale)
        context.clip(to: cameraRect)
        context.interpolationQuality = .medium
        frame.image.draw(in: cameraRect)
        if showJacket, let fit = frame.fit, let jacket = jacket, let texture = bodyTexture {
            drawArm(fit.left, left: true, foreground: false, jacket: jacket, into: context)
            drawArm(fit.right, left: false, foreground: false, jacket: jacket, into: context)
            drawTorso(fit.torso, texture: texture, into: context)
            drawArm(fit.left, left: true, foreground: true, jacket: jacket, into: context)
            drawArm(fit.right, left: false, foreground: true, jacket: jacket, into: context)
            for hand in frame.hands {
                context.saveGState()
                Self.clip(hand, in: context)
                frame.image.draw(in: cameraRect)
                context.restoreGState()
            }
        } else if showJacket && frame.fit == nil {
            let guide = CGRect(x: size.width * 0.18, y: size.height * 0.19, width: size.width * 0.64, height: size.height * 0.65)
            let outline = UIBezierPath(roundedRect: guide, cornerRadius: size.width * 0.08)
            UIColor.white.withAlphaComponent(0.62).setStroke()
            outline.lineWidth = 1.6
            outline.stroke()
        }
        context.restoreGState()
    }

    private func drawTorso(_ target: [ARPoseGeometry.Point], texture: UIImage, into context: CGContext) {
        var mesh: [ARPoseGeometry.Point] = []
        for row in 0...2 {
            let t = CGFloat(row * 273 - 100) / 330
            let left = target[0].between(target[3], by: t), right = target[1].between(target[2], by: t)
            let sourceLeft = 118 - 5 * t, sourceRight = 302 + 6 * t
            for column in 0...2 {
                let u = (CGFloat(column * 210) - sourceLeft) / (sourceRight - sourceLeft)
                mesh.append(left.between(right, by: u))
            }
        }
        for row in 0..<2 {
            for column in 0..<2 {
                let vertex = row * 3 + column
                triangle(texture, source: Self.sourceGrid, target: mesh, vertex, vertex + 1, vertex + 4, into: context)
                triangle(texture, source: Self.sourceGrid, target: mesh, vertex, vertex + 4, vertex + 3, into: context)
            }
        }
    }

    private func drawArm(_ arm: ARPoseGeometry.Arm?, left: Bool, foreground: Bool, jacket: UIImage, into context: CGContext) {
        guard let arm = arm, arm.crossesTorso == foreground else { return }
        let upper = left ? Self.upperLeft : Self.upperRight
        triangle(jacket, source: upper, target: arm.upper, 0, 1, 2, into: context)
        triangle(jacket, source: upper, target: arm.upper, 0, 2, 3, into: context)
        if let target = arm.lower {
            let lower = left ? Self.lowerLeft : Self.lowerRight
            triangle(jacket, source: lower, target: target, 0, 1, 2, into: context)
            triangle(jacket, source: lower, target: target, 0, 2, 3, into: context)
        }
    }

    private func triangle(_ image: UIImage, source: [ARPoseGeometry.Point], target: [ARPoseGeometry.Point],
                          _ i: Int, _ j: Int, _ k: Int, into context: CGContext) {
        let a = source[i], b = source[j] - a, c = source[k] - a
        let p = target[i], q = target[j] - p, r = target[k] - p
        let det = b.x * c.y - c.x * b.y
        guard abs(det) > 0.1, abs(q.x * r.y - r.x * q.y) > 0.1 else { return }
        let xx = (q.x * c.y - r.x * b.y) / det, xy = (r.x * b.x - q.x * c.x) / det
        let yx = (q.y * c.y - r.y * b.y) / det, yy = (r.y * b.x - q.y * c.x) / det
        let transform = CGAffineTransform(a: xx, b: yx, c: xy, d: yy,
            tx: p.x - xx * a.x - xy * a.y, ty: p.y - yx * a.x - yy * a.y)
        context.saveGState()
        Self.clip([target[i], target[j], target[k]], in: context)
        context.concatenate(transform)
        image.draw(in: CGRect(origin: .zero, size: Self.fabricSize))
        context.restoreGState()
    }

    private static func clip(_ points: [ARPoseGeometry.Point], in context: CGContext) {
        guard let first = points.first else { return }
        context.beginPath()
        context.move(to: first.cg)
        for point in points.dropFirst() { context.addLine(to: point.cg) }
        context.closePath()
        context.clip()
    }

    private static func points(_ xy: [CGFloat]) -> [ARPoseGeometry.Point] {
        stride(from: 0, to: xy.count, by: 2).map { ARPoseGeometry.Point(x: xy[$0], y: xy[$0 + 1]) }
    }
}
