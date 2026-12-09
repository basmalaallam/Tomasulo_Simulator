package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.FlowLayout;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

import javax.swing.JButton;
import javax.swing.JComboBox;
import javax.swing.JFileChooser;
import javax.swing.JLabel;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JSplitPane;
import javax.swing.JTable;
import javax.swing.JTextArea;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;

import tomasulo.Examples;
import tomasulo.Parser;
import tomasulo.Program;

/** Program page: the assembly editor, the built-in examples and the parser messages. */
class ProgramPanel extends JPanel {
    private final Main app;
    private final JTextArea editor = new JTextArea();
    private final JTable messages = Ui.table("Line", "Type", "Message");
    private final JTable examples = Ui.table("Example", "Category", "What it shows");
    private final JLabel status = new JLabel();
    private boolean loading;

    ProgramPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        editor.setFont(Ui.MONO.deriveFont(15f));
        editor.setTabSize(4);
        editor.setText(app.source);
        editor.getDocument().addDocumentListener(new DocumentListener() {
            public void insertUpdate(DocumentEvent e) { changed(); }
            public void removeUpdate(DocumentEvent e) { changed(); }
            public void changedUpdate(DocumentEvent e) { changed(); }
        });

        JButton open = new JButton("Open file…");
        open.addActionListener(e -> openFile());
        JButton save = new JButton("Save as…");
        save.addActionListener(e -> saveFile());
        JComboBox<String> load = new JComboBox<>();
        load.addItem("Load an example…");
        for (Examples.Example ex : Examples.ALL) load.addItem(ex.title);
        load.addActionListener(e -> {
            int i = load.getSelectedIndex();
            if (i > 0) loadExample(Examples.ALL.get(i - 1));
            load.setSelectedIndex(0);
        });
        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT));
        bar.add(open);
        bar.add(save);
        bar.add(load);
        bar.add(status);

        List<Object[]> rows = new ArrayList<>();
        for (Examples.Example ex : Examples.ALL) rows.add(new Object[] {ex.title, ex.category, ex.focus});
        Ui.setRows(examples, rows);
        examples.setAutoResizeMode(JTable.AUTO_RESIZE_LAST_COLUMN);
        Ui.widths(examples, 240, 85, 600);
        examples.addMouseListener(new java.awt.event.MouseAdapter() {
            @Override
            public void mouseClicked(java.awt.event.MouseEvent e) {
                int r = examples.getSelectedRow();
                if (e.getClickCount() == 2 && r >= 0) loadExample(Examples.ALL.get(r));
            }
        });
        Ui.widths(messages, 50, 70, 600);

        JPanel left = new JPanel(new BorderLayout());
        left.add(bar, BorderLayout.NORTH);
        left.add(new JScrollPane(editor), BorderLayout.CENTER);
        JSplitPane right = new JSplitPane(JSplitPane.VERTICAL_SPLIT,
                Ui.section("Messages (errors must be fixed before simulating)", messages),
                Ui.section("Test programs (double-click to load; loads its registers, memory and settings too)", examples));
        right.setResizeWeight(0.4);
        JSplitPane split = new JSplitPane(JSplitPane.HORIZONTAL_SPLIT, left, right);
        split.setResizeWeight(0.45);
        add(split, BorderLayout.CENTER);
        check();
    }

    private void changed() {
        if (loading) return;
        app.source = editor.getText();
        app.programName = "Custom program";
        check();
        if (app.sim != null) app.resetSimulation();
    }

    /** Parses the program and lists the messages. */
    private void check() {
        Parser.Result r = Parser.parse(app.source);
        List<Object[]> rows = new ArrayList<>();
        for (Program.Diagnostic d : r.diagnostics()) rows.add(new Object[] {d.line(), d.severity(), d.message()});
        Ui.setRows(messages, rows);
        status.setText(r.ok() ? "  ✔ " + r.program().size() + " instructions, ready to simulate" : "  ✖ the program has errors");
    }

    private void loadExample(Examples.Example ex) {
        loading = true;
        editor.setText(ex.code);
        editor.setCaretPosition(0);
        loading = false;
        app.source = ex.code;
        app.programName = ex.title;
        app.config = ex.config();
        app.configPanel.loadFromConfig();
        check();
        app.resetSimulation();
        app.tabs.setSelectedComponent(app.simulationPanel);
    }

    private void openFile() {
        JFileChooser fc = new JFileChooser();
        if (fc.showOpenDialog(this) != JFileChooser.APPROVE_OPTION) return;
        try {
            editor.setText(Files.readString(fc.getSelectedFile().toPath(), StandardCharsets.UTF_8));
            app.programName = fc.getSelectedFile().getName().replaceAll("\\.[^.]+$", "");
        } catch (IOException ex) {
            JOptionPane.showMessageDialog(this, "Cannot read the file: " + ex.getMessage());
        }
    }

    private void saveFile() {
        JFileChooser fc = new JFileChooser();
        if (fc.showSaveDialog(this) != JFileChooser.APPROVE_OPTION) return;
        try {
            Files.writeString(fc.getSelectedFile().toPath(), editor.getText(), StandardCharsets.UTF_8);
        } catch (IOException ex) {
            JOptionPane.showMessageDialog(this, "Cannot write the file: " + ex.getMessage());
        }
    }

    /** The program cannot be edited while a simulation is loaded (press Reset first). */
    void refreshLock() {
        editor.setEditable(app.sim == null);
    }
}
