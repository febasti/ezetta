use clap::Parser;
use fs_err as fs;
use nlprule::compile::{compile, Error};
use nlprule::{Rules, Tokenizer};
use std::io::{BufWriter, Write};
use std::path::PathBuf;

#[derive(Parser)]
#[clap(
    version = env!("CARGO_PKG_VERSION"),
    author = "Benjamin Minixhofer <bminixhofer@gmail.com>"
)]
pub struct BuildOptions {
    #[clap(long, parse(from_os_str))]
    pub build_dir: PathBuf,
    #[clap(long, parse(from_os_str))]
    pub tokenizer_out: PathBuf,
    #[clap(long, parse(from_os_str))]
    pub rules_out: PathBuf,
    /// Include the examples of the rules, which are needed by the `test` binaries.
    #[clap(long)]
    pub keep_examples: bool,
    /// Do not pack the dictionaries: the files are about twice as large, but load many times faster.
    #[clap(long)]
    pub unpacked: bool,
}

fn main() -> Result<(), Error> {
    env_logger::init();
    let opts = BuildOptions::parse();

    let mut tokenizer_sink = BufWriter::new(fs::File::create(&opts.tokenizer_out)?);
    let mut rules_sink = BufWriter::new(fs::File::create(&opts.rules_out)?);

    if !opts.unpacked {
        return compile(opts.build_dir, opts.keep_examples, rules_sink, tokenizer_sink);
    }
    let (mut tokenizer, mut rules) = (Vec::new(), Vec::new());
    compile(opts.build_dir, opts.keep_examples, &mut rules, &mut tokenizer)?;
    Tokenizer::from_reader(tokenizer.as_slice())?.to_writer_unpacked(&mut tokenizer_sink)?;
    Rules::from_reader(rules.as_slice())?.to_writer_unpacked(&mut rules_sink)?;
    tokenizer_sink.flush()?;
    Ok(rules_sink.flush()?)
}
