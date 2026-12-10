import ImageIO
import PhotosUI
import SwiftUI
import UIKit

struct LocalPhoto: Identifiable {
    let id = UUID()
    let pixels: CGImage
    let jpeg: Data

    var preview: UIImage { UIImage(cgImage: pixels) }
    var dataUrl: String { "data:image/jpeg;base64," + jpeg.base64EncodedString() }

    init(data: Data) throws {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2048
              ] as CFDictionary) else { throw TryOnError("无法读取图片，请另选一张。") }
        try self.init(pixels: thumbnail)
    }

    private init(pixels: CGImage) throws {
        guard pixels.width >= 256, pixels.height >= 256 else {
            throw TryOnError("商品图和人物照宽高都需要至少 256 像素。")
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let size = CGSize(width: CGFloat(pixels.width), height: CGFloat(pixels.height))
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIImage(cgImage: pixels).draw(in: CGRect(origin: .zero, size: size))
        }
        guard let jpeg = image.jpegData(compressionQuality: 0.94), jpeg.count <= 8 * 1024 * 1024 else {
            throw TryOnError("请换一张小于 8 MB 的图片。")
        }
        self.pixels = image.cgImage ?? pixels
        self.jpeg = jpeg
    }

    func crop(to rectangle: CGRect) throws -> LocalPhoto {
        let bounds = CGRect(x: 0, y: 0, width: CGFloat(pixels.width), height: CGFloat(pixels.height))
        let crop = rectangle.integral.intersection(bounds)
        guard crop.width >= 256, crop.height >= 256, let image = pixels.cropping(to: crop) else {
            throw TryOnError("请让裁剪范围保留至少 256 × 256 像素。")
        }
        return try LocalPhoto(pixels: image)
    }
}

struct PhotoButton: View {
    let title: String
    let onPhoto: (LocalPhoto) -> Void
    let onError: (String) -> Void
    @State private var item: PhotosPickerItem?

    var body: some View {
        PhotosPicker(selection: $item, matching: .images) { Label(title, systemImage: "photo") }
            .task(id: item) {
                guard let selection = item else { return }
                do {
                    guard let data = try await selection.loadTransferable(type: Data.self) else {
                        throw TryOnError("系统未返回图片，请重新选择。")
                    }
                    guard !Task.isCancelled, item == selection else { return }
                    onPhoto(try LocalPhoto(data: data))
                } catch {
                    guard !Task.isCancelled, item == selection else { return }
                    onError(error.localizedDescription)
                }
                if item == selection { item = nil }
            }
    }
}

struct CameraSheet: UIViewControllerRepresentable {
    let onFinish: (Data?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let controller = UIImagePickerController()
        controller.sourceType = .camera
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) { }
    func makeCoordinator() -> Coordinator { Coordinator(onFinish) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onFinish: (Data?) -> Void
        init(_ finish: @escaping (Data?) -> Void) { onFinish = finish }

        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onFinish((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.96))
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onFinish(nil) }
    }
}

struct GarmentCropSheet: View {
    let title: String
    let photo: LocalPhoto
    let onSave: (LocalPhoto) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var selection: CGRect = .null
    @State private var message = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                Text("从外套的一角拖到对角，把衣领、袖口和下摆框进去。")
                    .font(.footnote).foregroundStyle(.secondary)
                GeometryReader { geometry in
                    let size = geometry.size
                    let width = CGFloat(photo.pixels.width)
                    let height = CGFloat(photo.pixels.height)
                    let scale = min(size.width / width, size.height / height)
                    let frame = CGRect(x: (size.width - width * scale) / 2, y: (size.height - height * scale) / 2,
                                       width: width * scale, height: height * scale)
                    ZStack(alignment: .topLeading) {
                        Image(uiImage: photo.preview).resizable().scaledToFit()
                            .frame(width: size.width, height: size.height)
                        if !selection.isNull {
                            Rectangle().stroke(.orange, lineWidth: 2)
                                .frame(width: selection.width * scale, height: selection.height * scale)
                                .offset(x: frame.minX + selection.minX * scale, y: frame.minY + selection.minY * scale)
                        }
                    }
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 3).onChanged { drag in
                        guard scale > 0 else { return }
                        let a = drag.startLocation, b = drag.location
                        let area = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y))
                            .intersection(frame)
                        selection = area.isNull ? .null : CGRect(x: (area.minX - frame.minX) / scale,
                            y: (area.minY - frame.minY) / scale, width: area.width / scale, height: area.height / scale)
                        message = ""
                    })
                }
                if !message.isEmpty { Text(message).font(.footnote).foregroundStyle(.red) }
                Button("保存商品图") {
                    do { onSave(try photo.crop(to: selection)); dismiss() }
                    catch { message = error.localizedDescription }
                }
                .buttonStyle(.borderedProminent)
                .disabled(selection.isNull || selection.width < 256 || selection.height < 256)
            }
            .padding()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
        }
    }
}
