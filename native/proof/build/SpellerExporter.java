import java.io.InputStream;
import java.io.Writer;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Properties;
import morfologik.fsa.FSA;

/**
 * Exports a Morfologik spelling dictionary as lines of word, tab and frequency (0 to 25).
 *
 * LanguageTool's DictionaryExporter can only read dictionaries of the tagger.
 *
 * Usage: java -cp (classpath of LanguageTool) SpellerExporter.java (file.dict) (file.info) (output)
 */
public class SpellerExporter {
    public static void main(String[] args) throws Exception {
        Properties info = new Properties();
        try (InputStream stream = Files.newInputStream(Paths.get(args[1]))) {
            info.load(stream);
        }
        Charset charset = Charset.forName(info.getProperty("fsa.dict.encoding").trim());
        byte separator = info.getProperty("fsa.dict.separator").trim().getBytes(charset)[0];
        boolean hasFrequency =
            Boolean.parseBoolean(info.getProperty("fsa.dict.frequency-included", "false").trim());

        try (InputStream stream = Files.newInputStream(Paths.get(args[0]));
                Writer output = Files.newBufferedWriter(Paths.get(args[2]))) {
            for (ByteBuffer entry : FSA.read(stream)) {
                byte[] bytes = new byte[entry.remaining()];
                entry.get(bytes);
                int length = bytes.length;
                int frequency = 0;
                // the frequency is a letter after the last separator
                if (hasFrequency && length > 2 && bytes[length - 2] == separator) {
                    frequency = Math.max(0, Math.min(25, bytes[length - 1] - 'A'));
                    length -= 2;
                } else if (length > 1 && bytes[length - 1] == separator) {
                    length--;
                }
                String word = new String(bytes, 0, length, charset);
                output.write(word + "\t" + frequency + "\n");
            }
        }
    }
}
