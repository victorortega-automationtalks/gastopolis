import UIKit
import WebKit

/// Lo que guarda la app (copias, informes, CSV) sale por la hoja de compartir del iPhone: Archivos, AirDrop, WhatsApp…
/// La web manda `{ name, data }` con el contenido en base64 (`saveFile`, en src/platform) y recibe true si se ha
/// guardado o enviado y false si se cancela.
final class FileSharing: NSObject, WKScriptMessageHandlerWithReply {
    private weak var presenter: UIViewController?

    init(presenter: UIViewController) {
        self.presenter = presenter
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let body = message.body as? [String: String], let name = body["name"], let data = body["data"].flatMap({ Data(base64Encoded: $0) }) else {
            return (nil, "No se ha podido preparar el archivo")
        }
        // Una carpeta para cada archivo: así conserva su nombre tal cual y se borra entera al terminar.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        do {
            let file = folder.appendingPathComponent(name.replacingOccurrences(of: "/", with: "_"))
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file)
            return (await share(file), nil)
        } catch {
            return (nil, "No se ha podido preparar el archivo: \(error.localizedDescription)")
        }
    }

    @MainActor
    private func share(_ file: URL) async -> Bool {
        guard let presenter, presenter.presentedViewController == nil else { return false }
        return await withCheckedContinuation { continuation in
            var pending: CheckedContinuation<Bool, Never>? = continuation
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            sheet.completionWithItemsHandler = { activity, completed, _, _ in
                // Al cancelar una opción (p. ej. «Guardar en Archivos») la hoja sigue abierta: aún no hay respuesta.
                guard completed || activity == nil else { return }
                pending?.resume(returning: completed)
                pending = nil
            }
            presenter.present(sheet, animated: true)
        }
    }
}
