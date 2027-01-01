import XCTest

/// La app de verdad en un iPhone simulado, de principio a fin: arranca sin nada alrededor, los datos siguen ahí al
/// cerrarla, y una copia cifrada sale por la hoja de compartir y vuelve a entrar.
@MainActor
final class GastopolisUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
    }

    func testLosDatosSeQuedanYLaCopiaVaYVuelve() {
        app.launch()
        tap(button("Ver con datos de ejemplo"))
        XCTAssert(text("Llevas gastado").waitForExistence(timeout: 20), app.debugDescription)
        snapshot("1 Inicio")

        tap(button("Explorar"))
        XCTAssert(button("Ciudad").waitForExistence(timeout: 20), app.debugDescription)
        sleep(6)
        snapshot("2 Ciudad en 3D")

        // Cerrada del todo y abierta otra vez: sigue todo.
        app.terminate()
        let start = Date()
        app.launch()
        XCTAssert(text("Llevas gastado").waitForExistence(timeout: 20), app.debugDescription)
        print("RESULTADO segundo arranque \(Date().timeIntervalSince(start)) s")

        openSettings()
        tap(button("Hacer copia"))
        type("clave de prueba", in: app.secureTextFields.element(boundBy: 0))
        type("clave de prueba", in: app.secureTextFields.element(boundBy: 1))
        snapshot("3 Copia con contraseña")
        tap(button("Guardar cifrada"))
        XCTAssert(any("Guardar en Archivos").waitForExistence(timeout: 30), app.debugDescription)
        sleep(2)
        snapshot("4 Hoja de compartir")
        print("ARBOL compartir\n\(app.debugDescription)")
        any("Guardar en Archivos").tap()
        sleep(4)
        snapshot("5 Guardar en Archivos")
        print("ARBOL guardar\n\(app.debugDescription)")
        tap(button("Guardar"))
        XCTAssert(text("Copia cifrada lista").waitForExistence(timeout: 20), app.debugDescription)
        let saved = text("Copia cifrada lista").label
        snapshot("6 Copia lista")

        tap(button("Quitar datos de ejemplo"))
        XCTAssert(button("Cargar datos de ejemplo").waitForExistence(timeout: 20), app.debugDescription)

        tap(button("Restaurar copia"))
        sleep(4)
        snapshot("7 Elegir la copia")
        print("ARBOL elegir\n\(app.debugDescription)")
        tap(any("gastopolis-copia-cifrada"))
        type("clave de prueba", in: app.secureTextFields.firstMatch)
        tap(button("Restaurar"))
        XCTAssert(text("Copia restaurada").waitForExistence(timeout: 30), app.debugDescription)
        print("RESULTADO \(saved) | \(text("Copia restaurada").label)")
        snapshot("8 Copia restaurada")
    }

    private func openSettings() {
        tap(app.buttons.matching(NSPredicate(format: "label == 'Más' OR label BEGINSWITH 'Más,'")).firstMatch)
        tap(button("Ajustes"))
    }

    private func button(_ name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    private func text(_ start: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    private func any(_ name: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    private func tap(_ element: XCUIElement) {
        XCTAssert(element.waitForExistence(timeout: 20), "No aparece \(element)\n\(app.debugDescription)")
        element.tap()
    }

    private func type(_ text: String, in field: XCUIElement) {
        tap(field)
        field.typeText(text)
    }

    private func snapshot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
