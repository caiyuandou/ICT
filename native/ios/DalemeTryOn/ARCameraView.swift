import AVFoundation
import CoreImage
import ImageIO
import SwiftUI
import UIKit
import Vision

struct ARCameraView: View {
    let showsClose: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var camera = ARCameraSession()
    @State private var showJacket = true

    init(showsClose: Bool = true) { self.showsClose = showsClose }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 10) {
                Text("优衣库 U 工装茄克 486816 · 38 深棕色")
                    .font(.subheadline.weight(.semibold))
                ARCameraSurface(camera: camera, showJacket: showJacket)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                Text(camera.status).font(.footnote.weight(.semibold))
                Text("正对镜头，再慢慢抬手、轻微转身或把手横过胸前。")
                    .font(.footnote).foregroundStyle(.secondary)
                HStack {
                    Button(showJacket ? "查看原相机画面" : "恢复外套试穿") { showJacket.toggle() }
                        .buttonStyle(.bordered)
                    if camera.permissionDenied {
                        Button("打开相机权限设置") {
                            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                        }
                    }
                }
            }
            .padding()
            .navigationTitle("相机试穿")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if showsClose {
                    ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
                }
                ToolbarItem(placement: .primaryAction) { Button("切换镜头") { camera.switchCamera() } }
            }
        }
        .onAppear { if scenePhase == .active { camera.start() } }
        .onChange(of: scenePhase) { phase in
            if phase == .active { camera.start() } else { camera.stop() }
        }
        .onDisappear { camera.stop() }
    }
}

private struct ARCameraSurface: UIViewRepresentable {
    let camera: ARCameraSession
    let showJacket: Bool

    func makeUIView(context: Context) -> ARJacketPreview {
        let view = ARJacketPreview(frame: .zero)
        camera.preview = view
        return view
    }

    func updateUIView(_ view: ARJacketPreview, context: Context) { view.setJacketVisible(showJacket) }
}

private final class ARCameraSession: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    @Published private(set) var status = "让肩膀、双手和腰进入画面。"
    @Published private(set) var permissionDenied = false
    weak var preview: ARJacketPreview?

    private let queue = DispatchQueue(label: "cn.daleme.tryon.ar-capture", qos: .userInitiated)
    private let imageContext = CIContext(options: [.cacheIntermediates: false])
    private let body = VNDetectHumanBodyPoseRequest()
    private let hands = VNDetectHumanHandPoseRequest()
    private var direction: AVCaptureDevice.Position = .front
    private var visible = false
    private var generation = 0

    // The capture session, model requests, and previous pose belong to the serial video queue.
    private var session: AVCaptureSession?
    private var output: AVCaptureVideoDataOutput?
    private var cameraGeneration = 0
    private var frameDirection: AVCaptureDevice.Position = .front
    private var previous: ARPoseGeometry.Pose = [:]
    private var lastFrame = 0.0

    private static let joints: [ARPoseGeometry.Joint: VNHumanBodyPoseObservation.JointName] = [
        .leftShoulder: .leftShoulder, .rightShoulder: .rightShoulder, .leftElbow: .leftElbow, .rightElbow: .rightElbow,
        .leftWrist: .leftWrist, .rightWrist: .rightWrist, .leftHip: .leftHip, .rightHip: .rightHip,
    ]

    func start() {
        guard !visible else { return }
        visible = true
        generation += 1
        let token = generation
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: open(token)
        case .notDetermined:
            status = "请允许相机权限。"
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self = self, self.visible, self.generation == token else { return }
                    if granted { self.open(token) } else { self.denied() }
                }
            }
        default: denied()
        }
    }

    func stop() {
        guard visible else { return }
        visible = false
        generation += 1
        preview?.setFrame(nil)
        queue.async { [self] in stopCapture() }
    }

    func switchCamera() {
        guard visible, AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
        direction = direction == .front ? .back : .front
        generation += 1
        preview?.setFrame(nil)
        open(generation)
    }

    private func denied() {
        permissionDenied = true
        status = "相机权限未开启。可在设置中允许后再次试穿。"
    }

    private func open(_ token: Int) {
        permissionDenied = false
        status = "正在打开相机…"
        let position = direction
        queue.async { [self] in configure(position, token: token) }
    }

    private func stopCapture() {
        output?.setSampleBufferDelegate(nil, queue: nil)
        session?.stopRunning()
        output = nil
        session = nil
        previous = [:]
        lastFrame = 0
    }

    private func configure(_ position: AVCaptureDevice.Position, token: Int) {
        stopCapture()
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position)
                ?? AVCaptureDevice.default(for: .video) else {
            publish("这里没有可用相机，请在 iPhone 真机上试穿。", token: token)
            return
        }
        do {
            let input = try AVCaptureDeviceInput(device: device)
            let next = AVCaptureSession()
            next.beginConfiguration()
            if next.canSetSessionPreset(.vga640x480) { next.sessionPreset = .vga640x480 }
            let video = AVCaptureVideoDataOutput()
            video.alwaysDiscardsLateVideoFrames = true
            video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            guard next.canAddInput(input) else {
                next.commitConfiguration()
                publish("无法连接相机，可切换镜头重试。", token: token)
                return
            }
            next.addInput(input)
            guard next.canAddOutput(video) else {
                next.commitConfiguration()
                publish("无法读取相机画面。", token: token)
                return
            }
            next.addOutput(video)
            if let connection = video.connection(with: .video) {
                if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
                if connection.isVideoMirroringSupported {
                    connection.automaticallyAdjustsVideoMirroring = false
                    connection.isVideoMirrored = device.position == .front
                }
            }
            next.commitConfiguration()
            hands.maximumHandCount = 2
            cameraGeneration = token
            frameDirection = device.position
            session = next
            output = video
            video.setSampleBufferDelegate(self, queue: queue)
            next.startRunning()
        } catch {
            publish("无法启动相机，可切换镜头重试。", token: token)
        }
    }

    private func publish(_ text: String, token: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.visible, self.generation == token else { return }
            if self.status != text { self.status = text }
        }
    }

    func captureOutput(_ source: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let now = ProcessInfo.processInfo.systemUptime
        guard source === output, now - lastFrame >= 1.0 / 18.0, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let elapsed = now - lastFrame
        lastFrame = now
        let raw = CIImage(cvPixelBuffer: buffer)
        let oriented = raw.extent.width > raw.extent.height
            ? raw.oriented(frameDirection == .front ? .left : .right) : raw
        guard let image = imageContext.createCGImage(oriented, from: oriented.extent) else { return }
        let rect = CGRect(x: 0, y: 0, width: CGFloat(image.width), height: CGFloat(image.height))
        let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
        var pose: ARPoseGeometry.Pose = [:]
        if (try? handler.perform([body])) != nil,
           let observation = body.results?.first,
           let recognized = try? observation.recognizedPoints(.all) {
            for (id, joint) in Self.joints {
                if let point = recognized[joint], point.confidence >= 0.28 {
                    pose[id] = pixelPoint(point.location, in: rect)
                }
            }
        }
        let smooth = ARPoseGeometry.smooth(previous: elapsed > 0.23 ? [:] : previous,
                                          current: pose, fraction: CGFloat(1 - exp(-elapsed / 0.054)))
        let fit = ARPoseGeometry.fit(smooth, in: rect)
        previous = fit == nil ? [:] : smooth
        let coveringHands = fit.map { attachedHands(handler, fit: $0, rect: rect) } ?? []
        let token = cameraGeneration
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.visible, token == self.generation else { return }
            self.preview?.setFrame(.init(image: UIImage(cgImage: image), fit: fit, hands: coveringHands))
            let text = fit == nil ? "请正对镜头，让肩膀和腰进入画面。" : "已跟踪上身 · 试着抬手或轻微转身"
            if self.status != text { self.status = text }
        }
    }

    private func attachedHands(_ handler: VNImageRequestHandler, fit: ARPoseGeometry.Fit, rect: CGRect) -> [[ARPoseGeometry.Point]] {
        let wrists = [fit.left, fit.right].compactMap { arm -> ARPoseGeometry.Point? in
            guard let arm = arm, arm.crossesTorso else { return nil }
            return arm.wrist
        }
        guard !wrists.isEmpty, (try? handler.perform([hands])) != nil else { return [] }
        return (hands.results ?? []).compactMap { observation in
            guard let points = try? observation.recognizedPoints(.all), let wrist = points[.wrist], wrist.confidence >= 0.25,
                  wrists.contains(where: { ($0 - pixelPoint(wrist.location, in: rect)).length < fit.shoulderWidth * 0.33 }) else { return nil }
            let visible = points.values.filter { $0.confidence >= 0.28 }.map { pixelPoint($0.location, in: rect) }
            let polygon = ARPoseGeometry.hull(visible)
            guard polygon.count >= 3 else { return nil }
            let center = polygon.reduce(ARPoseGeometry.Point(x: 0, y: 0), +) * (1 / CGFloat(polygon.count))
            return polygon.map { center + ($0 - center) * 1.13 }
        }
    }

    private func pixelPoint(_ point: CGPoint, in rect: CGRect) -> ARPoseGeometry.Point {
        .init(x: point.x * rect.width, y: (1 - point.y) * rect.height)
    }
}
