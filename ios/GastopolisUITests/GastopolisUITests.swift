import XCTest

/// La app de verdad en un iPhone simulado, en español. Cada prueba deja sus capturas.
@MainActor
final class GastopolisUITests: XCTestCase {
    private let app = XCUIApplication()
    private let password = "clave de prueba"
    /// «Guardar en Archivos», en la hoja de compartir.
    private var saveToFiles: XCUIElement { app.cells["Guardar en Archivos"] }
    /// La barra de arriba de Archivos, al guardar y al elegir.
    private var files: XCUIElement { app.navigationBars["FullDocumentManagerViewControllerNavigationBar"] }

    override func setUp() {
        continueAfterFailure = false
    }

    /// Los datos siguen ahí al cerrarla, y una copia cifrada sale a Archivos y vuelve a entrar, como al estrenar un iPhone.
    func testLosDatosSeQuedanYLaCopiaVaYVuelve() {
        app.launch()
        loadSample()
        snapshot("1 Inicio")
        tap(button("Explorar"))
        waitFor(button("Ciudad"))
        sleep(6) // Lo que tarda en levantarse la ciudad.
        snapshot("2 Ciudad")

        app.terminate()
        app.launch()
        waitFor(text("Llevas gastado"))

        askForCopy()
        snapshot("3 Hoja de compartir")
        tap(saveToFiles)
        tap(files.buttons["Guardar"])
        waitFor(text("Copia cifrada lista"))
        let count = text("Copia cifrada lista").label.replacingOccurrences(of: "Copia cifrada lista: ", with: "")
        snapshot("4 Copia guardada")

        tap(button("Quitar datos de ejemplo"))
        waitFor(button("Cargar datos de ejemplo"))
        tap(button("Inicio"))
        waitFor(button("Empezar en blanco"))
        app.swipeUp()
        snapshot("5 Bienvenida")
        tap(button("Restaurar copia"))
        tap(app.tabBars["DOC.browsingModeTabBar"].buttons["Explorar"])
        let copy = app.cells.matching(NSPredicate(format: "identifier BEGINSWITH 'gastopolis-copia-cifrada'")).firstMatch
        if !copy.waitForExistence(timeout: 10) {
            tap(app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'En mi iPhone'")).firstMatch)
        }
        snapshot("6 Elegir la copia")
        tap(copy)
        type(password, in: app.secureTextFields.firstMatch)
        tap(app.buttons["Restaurar"])
        waitFor(text("Copia restaurada: \(count)"))
        waitFor(text("Llevas gastado"))
        snapshot("7 Copia restaurada")
    }

    /// Cancelar, dentro de Archivos o en la propia hoja, no deja nada a medias: se puede volver a guardar.
    func testSePuedeCancelarYVolverAGuardar() {
        app.launch()
        askForCopy()
        tap(saveToFiles)
        // Archivos se abre en una carpeta; la «X» está un nivel más arriba.
        waitFor(files.buttons["Guardar"])
        tap(files.buttons["BackButton"])
        tap(files.buttons["Cancelar"])
        XCTAssert(files.waitForNonExistence(timeout: 20), app.debugDescription)
        snapshot("8 Tras cancelar en Archivos")
        if saveToFiles.exists { closeSheet() }
        waitFor(button("Guardar cifrada"))
        XCTAssert(button("Guardar cifrada").isEnabled, app.debugDescription)
        tap(button("Guardar cifrada"))
        waitFor(saveToFiles)
    }

    /// Los informes salen en PDF, y la barra de estado sigue al tema claro.
    func testInformeEnPDFYTemaClaro() {
        app.launch()
        loadSample()
        open("Informes")
        tap(button("Descargar PDF"))
        waitFor(saveToFiles)
        snapshot("9 Informe en PDF")
        closeSheet()
        waitFor(button("Descargar PDF"))

        open("Ajustes")
        tap(button("Polar"))
        tap(button("Inicio"))
        waitFor(text("Llevas gastado"))
        snapshot("10 Tema claro")
        open("Ajustes")
        tap(button("Neón"))
    }

    /// Si la app está vacía, carga los datos de ejemplo.
    private func loadSample() {
        let start = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Ver con datos de ejemplo' OR label BEGINSWITH 'Llevas gastado'")).firstMatch
        // En un simulador recién encendido, la primera vez pasan más de 20 segundos hasta que pinta la web.
        XCTAssert(start.waitForExistence(timeout: 120), app.debugDescription)
        if start.label.hasPrefix("Ver") { start.tap() }
        waitFor(text("Llevas gastado"))
    }

    /// Ajustes → «Hacer copia» con contraseña, hasta que sale la hoja de compartir.
    private func askForCopy() {
        open("Ajustes")
        tap(button("Hacer copia"))
        type(password, in: app.secureTextFields.element(boundBy: 0))
        type(password, in: app.secureTextFields.element(boundBy: 1))
        tap(button("Guardar cifrada"))
        waitFor(saveToFiles)
    }

    /// Una pantalla del menú «Más» (que puede llevar detrás cuántos hay sin clasificar).
    private func open(_ screen: String) {
        tap(app.buttons.matching(NSPredicate(format: "label == 'Más' OR label BEGINSWITH 'Más,'")).firstMatch)
        tap(button(screen))
    }

    /// La hoja de compartir se cierra tocando fuera.
    private func closeSheet() {
        app.otherElements["PopoverDismissRegion"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
        XCTAssert(saveToFiles.waitForNonExistence(timeout: 20), app.debugDescription)
    }

    private func button(_ name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    private func text(_ start: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    private func waitFor(_ element: XCUIElement) {
        XCTAssert(element.waitForExistence(timeout: 30), "No aparece \(element)\n\(app.debugDescription)")
    }

    private func tap(_ element: XCUIElement) {
        waitFor(element)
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
