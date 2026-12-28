import java.io.BufferedOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Properties;
import morfologik.fsa.FSA;

/**
 * Writes the words of a Morfologik dictionary with a tab and their frequency (0 to 25), as Morfologik's speller reads
 * them: a word ends at the first separator, and the frequency is the last byte of its first entry. So this also works
 * for dictionaries of a tagger.
 *
 * Usage: java -cp (classpath of LanguageTool) SpellingWords.java (file.dict) (file.info) (output)
 */
public class SpellingWords {
    public static void main(String[] args) throws Exception {
        Properties info = new Properties();
        try (InputStream stream = Files.newInputStream(Paths.get(args[1]))) {
            info.load(stream);
        }
        Charset charset = Charset.forName(info.getProperty("fsa.dict.encoding").trim());
        byte separator = info.getProperty("fsa.dict.separator").trim().getBytes(charset)[0];
        boolean hasFrequency = Boolean.parseBoolean(info.getProperty("fsa.dict.frequency-included", "false").trim());

        byte[] previous = new byte[0];
        try (InputStream stream = Files.newInputStream(Paths.get(args[0]));
                OutputStream output = new BufferedOutputStream(Files.newOutputStream(Paths.get(args[2])), 1 << 20)) {
            for (ByteBuffer entry : FSA.read(stream)) {
                byte[] bytes = new byte[entry.remaining()];
                entry.get(bytes);
                int length = 0;
                while (length < bytes.length && bytes[length] != separator) {
                    length++;
                }
                byte[] word = Arrays.copyOf(bytes, length);
                if (length == 0 || Arrays.equals(word, previous)) {
                    continue;
                }
                previous = word;
                int frequency = 0;
                if (hasFrequency && length < bytes.length) {
                    frequency = Math.max(0, Math.min(25, bytes[bytes.length - 1] - 'A'));
                }
                output.write(charset == StandardCharsets.UTF_8 ? word : new String(word, charset).getBytes("UTF-8"));
                output.write(("\t" + frequency + "\n").getBytes("UTF-8"));
            }
        }
    }
}
