import os, tempfile, subprocess, hashlib, unittest, sys
from pathlib import Path
T=tempfile.TemporaryDirectory(); root=Path(T.name)
os.environ['BLOG_STUDIO_HOME']=str(root/'studio'); os.environ['BLOG_STUDIO_TEST']='1'
import app
class StudioTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir=root); self.dir=Path(self.tmp.name); self.remote=self.dir/'remote.git'; self.repo=self.dir/'repo'; self.repo.mkdir()
        def run(*args): subprocess.run(args,check=True,capture_output=True)
        run('git','init','--bare',str(self.remote)); run('git','init','-b','master',str(self.repo)); run('git','-C',str(self.repo),'config','user.name','Test'); run('git','-C',str(self.repo),'config','user.email','test@example.invalid')
        (self.repo/'_posts').mkdir(); (self.repo/'_config.yml').write_text('theme: jekyll-theme-chirpy\n'); self.old=self.repo/'_posts/2026-01-01-existing.md'; self.old.write_text('---\ntitle: Existing\nauthor: Equinox134\ndate: 2026-01-01\ncategories: [Math]\ncustom: retained\nmath: true\n---\nOriginal\n')
        run('git','-C',str(self.repo),'add','.'); run('git','-C',str(self.repo),'commit','-m','initial'); run('git','-C',str(self.repo),'remote','add','origin',str(self.remote)); run('git','-C',str(self.repo),'push','-u','origin','master'); app.jsonsave(app.SETTINGS,{'repo':str(self.repo)})
    def tearDown(self): self.tmp.cleanup()
    def make(self): return app.draft_write(app.new_draft({'title':'A new theorem','date':'2026-01-02','categories':['Math','Graph Theory'],'tags':['Computer','Science']}, 'A test: $x^2$.'))
    def digest(self,d): return hashlib.sha256(app.draft_plan(d)['content'].encode()).hexdigest()
    def test_publish_and_image(self):
        d = self.make()
        image = app.add_asset(d['id'], 'fig.png', 'aGVsbG8=')
        unused = app.add_asset(d['id'], 'unused.png', 'aGVsbG8=')
        d = app.save_fields(d['id'], {'body': f'<figure><img src="/{image["path"]}" width="320"></figure>'})
        target = f'assets/img/blog-studio/a-new-theorem/{image["name"]}'
        post = self.repo / '_posts/2026-01-02-a-new-theorem.md'
        self.assertEqual(app.draft_plan(d)['paths'], ['_posts/' + post.name, target])
        self.assertFalse((self.repo / target).exists())
        result = app.publish(d['id'], self.digest(d))
        self.assertEqual(result['status'], 'pushed')
        self.assertEqual((self.repo / target).read_bytes(), b'hello')
        self.assertFalse((self.repo / Path(target).parent / unused['name']).exists())
        self.assertIn(f'src="/{target}" width="320"', post.read_text(encoding='utf-8'))
        self.assertEqual(app.git(self.repo,'rev-parse','HEAD'), app.git(self.repo,'rev-parse','origin/master'))
        d = app.save_fields(d['id'], {'title': 'Renamed theorem'})
        self.assertEqual(app.draft_plan(d)['paths'], ['_posts/' + post.name, target])

    def test_legacy_draft_keeps_published_image_path(self):
        d = self.make()
        image = app.add_asset(d['id'], 'fig.png', 'aGVsbG8=')
        body = f'![fig](/{image["path"]})'
        self.old.write_text(self.old.read_text(encoding='utf-8') + body, encoding='utf-8')
        d = app.draft_load(d['id'])
        d.update(filename=self.old.name, body=body, revision=app.fingerprint(self.old))
        self.assertEqual(app.draft_plan(d, self.repo)['paths'], ['_posts/' + self.old.name, image['path']])
    def test_preserve_unknown_metadata_edit(self):
        m,b=app.split_post(self.old.read_text()); d=app.draft_write(app.new_draft(m,b,self.old.name,app.fingerprint(self.old))); d=app.save_fields(d['id'],{'title':'Updated','body':'Edited'}); result=app.publish(d['id'],self.digest(d)); self.assertEqual(result['status'],'pushed'); meta,body=app.split_post(self.old.read_text()); self.assertEqual(meta['custom'],'retained'); self.assertEqual(meta['title'],'Updated'); self.assertIn('Edited',body)
    def test_dirty_guard(self):
        d=self.make(); (self.repo/'other.txt').write_text('unrelated'); self.assertRaises(app.Problem,app.publish,d['id'],self.digest(d)); self.assertEqual((self.repo/'other.txt').read_text(),'unrelated')
    def test_no_overwrite(self):
        d=app.draft_write(app.new_draft({'title':'Existing','date':'2026-01-01'},'New content')); self.assertRaises(app.Problem,app.publish,d['id'],self.digest(d)); self.assertIn('Original',self.old.read_text())
    def test_stale_review(self):
        d=self.make(); old=self.digest(d); app.save_fields(d['id'],{'body':'Changed'}); self.assertRaises(app.Problem,app.publish,d['id'],old)
    def test_delete(self):
        r=app.delete_post(self.old.name,app.fingerprint(self.old)); self.assertEqual(r['status'],'pushed'); self.assertFalse(self.old.exists())
    def test_preview(self):
        result=app.preview('## Hello\n\n$x^2$\n\n```mermaid\ngraph TD\nA-->B\n```'); self.assertIn('<h2',result); self.assertIn('math',result); self.assertIn('mermaid',result)
    def test_push_failure(self):
        # A remote pre-receive hook rejects pushes while still permitting fetch.
        hook=self.remote/'hooks/pre-receive'; hook.write_text('#!/bin/sh\nexit 1\n'); hook.chmod(0o755); d=self.make(); result=app.publish(d['id'],self.digest(d)); self.assertEqual(result['status'],'pending'); self.assertTrue((self.repo/'_posts/2026-01-02-a-new-theorem.md').is_file()); self.assertIsNotNone(app.draft_load(d['id'])['revision'])

class RichPreviewTest(unittest.TestCase):
    def test_toolbar_alignment_preserves_markdown_and_image_styles(self):
        body = ('<div style="text-align: justify" markdown="1">\n\n'
                '**Bold** with [a link](/about/).\n\n> A quotation.\n\n'
                '~~~html\n</div>\n~~~\n\nStill aligned.\n\n</div>\n\n'
                '<figure><img src="/assets/a.png" width="160" '
                'style="display: block; margin-left: auto; margin-right: 0px">'
                '<figcaption align="center">A &amp; B</figcaption></figure>')
        aligned, figure = app.live_blocks(body)
        self.assertIn('<div style="text-align: justify">', aligned['html'])
        self.assertIn('<strong>Bold</strong>', aligned['html'])
        self.assertIn('<a href="/about/">a link</a>', aligned['html'])
        self.assertIn('<blockquote>', aligned['html'])
        self.assertIn('<p>Still aligned.</p>', aligned['html'])
        self.assertIn('width="160"', figure['html'])
        self.assertIn('display: block; margin-left: auto; margin-right: 0px', figure['html'])
        self.assertIn('<figcaption style="text-align: center">A &amp; B</figcaption>', figure['html'])
        self.assertIn(aligned['html'], app.preview(body))

    def test_centered_figures_render_as_one_editable_block(self):
        for image in ('<img src="/assets/bridge.png" width="320">', '![Bridge](/assets/bridge.png)'):
            with self.subTest(image=image):
                source = ('<figure>\n<center>\n' + image + '\n</center>\n\n'
                          '<figcaption align = "center">An <em>outer</em> bridge</figcaption>\n'
                          '</figure>\n\n# Next section')
                figure, heading = app.live_blocks(source)
                self.assertTrue(figure['figure'])
                self.assertEqual(figure['lines'], [0, 7])
                self.assertIn('<center>', figure['html'])
                self.assertIn('<img src="/assets/bridge.png"', figure['html'])
                self.assertIn('<figcaption style="text-align: center">An <em>outer</em> bridge</figcaption>',
                              figure['html'])
                self.assertNotIn('&lt;center&gt;', figure['html'])
                self.assertIn(figure['html'], app.preview(source))
                self.assertEqual(heading['html'], '<h1>Next section</h1>\n')

    def test_live_markdown_blocks_use_document_context(self):
        source = (
            '# 제목\n\n- bullet\n  - nested\n\n1. ordered\n\n'
            '| Left | Right |\n| :--- | ---: |\n| **bold** | \x60code\x60 |\n\n'
            '> *quote* ~~deleted~~ [reference][ref]\n\n'
            '---\n\n[ref]: https://example.com\n\n'
            'Plain text.\n\n![reference image][fig]\n\n[fig]: /assets/figure.png\n'
        )
        blocks = app.live_blocks(source)
        self.assertEqual(blocks[0]['lines'], [0, 1])
        self.assertEqual(blocks[0]['html'], '<h1>제목</h1>\n')
        output = ''.join(block['html'] for block in blocks)
        for tag in ('<ul>', '<ol>', '<table>', '<strong>', '<code>', '<blockquote>', '<em>', '<s>', '<hr'):
            self.assertIn(tag, output)
        self.assertIn('href="https://example.com"', output)
        self.assertIn('src="/assets/figure.png"', output)
        self.assertNotIn('Plain text.', output)

    def test_live_highlighting_matches_preview(self):
        code = 'const html = "<script>example()</script>";\n'
        result = app.Handler.action(None, '/api/highlight', {'code': code, 'language': 'js'})
        self.assertIn('<span style=', result)
        self.assertIn(result, app.preview('~~~js\n' + code + '~~~'))
        self.assertNotIn('<script>', result)
        self.assertEqual(app.Handler.action(None, '/api/highlight', {'code': code, 'language': 'unknown'}), '')

    def test_figure_and_highlighting(self):
        figure = ('<figure><img src="/assets/그림.png" width="320" onerror="alert(1)">'
                  '<figcaption>Graph &amp; tree</figcaption></figure>')
        result = app.preview(figure + '\n\n~~~python\nprint(42)\n~~~')
        self.assertIn('<img src="/assets/그림.png" width="320">', result)
        self.assertIn('<figcaption>Graph &amp; tree</figcaption>', result)
        self.assertIn('<span style=', result)
        self.assertNotIn('onerror=', result)

    def test_figure_rejects_unsafe_markup(self):
        result = app.preview('<figure><img src="javascript:alert(1)" srcset="javascript:x 1x" '
                             'style="width: 60%; background: url(https://example.com/x)">'
                             '<script>example()</script></figure>')
        self.assertIn('<img style="width: 60%">', result)
        self.assertNotIn('srcset=', result)
        self.assertNotIn('javascript:', result)
        self.assertNotIn('<script>', result)

if __name__=='__main__': unittest.main(verbosity=2)
